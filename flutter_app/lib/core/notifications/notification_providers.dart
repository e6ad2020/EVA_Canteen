import 'dart:async';

import 'package:equatable/equatable.dart';
import 'package:flutter/foundation.dart'
    show TargetPlatform, defaultTargetPlatform, kIsWeb;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../features/auth/state/auth_provider.dart';
import '../../features/student/state/student_orders_provider.dart';
import '../models/domain_models.dart';
import '../network/eva_realtime_client.dart';
import '../state/app_preferences_provider.dart';
import '../state/i18n_provider.dart';
import '../state/network_providers.dart';
import '../state/ui_notice_provider.dart';
import 'notification_service.dart';

final notificationServiceProvider = Provider<NotificationService>((Ref ref) {
  if (!ref.watch(realtimeAutoStartProvider)) {
    final noop = NoopNotificationService();
    ref.onDispose(noop.dispose);
    return noop;
  }

  final supportedPlatform =
      kIsWeb ||
      defaultTargetPlatform == TargetPlatform.android ||
      defaultTargetPlatform == TargetPlatform.iOS;

  final NotificationService service = supportedPlatform
      ? FcmNotificationService()
      : NoopNotificationService();
  ref.onDispose(service.dispose);
  return service;
});

class PendingDeepLinkNotifier extends Notifier<String?> {
  @override
  String? build() => null;

  void setPending(String routeLocation) {
    state = routeLocation;
  }

  void clear() {
    state = null;
  }
}

final pendingDeepLinkProvider =
    NotifierProvider<PendingDeepLinkNotifier, String?>(
      PendingDeepLinkNotifier.new,
    );

class NotificationState extends Equatable {
  const NotificationState({
    required this.permissionState,
    required this.currentToken,
    required this.initialized,
    required this.syncBusy,
    required this.promptedAfterFirstOrder,
  });

  final PushPermissionState permissionState;
  final String? currentToken;
  final bool initialized;
  final bool syncBusy;
  final bool promptedAfterFirstOrder;

  NotificationState copyWith({
    PushPermissionState? permissionState,
    String? currentToken,
    bool clearToken = false,
    bool? initialized,
    bool? syncBusy,
    bool? promptedAfterFirstOrder,
  }) {
    return NotificationState(
      permissionState: permissionState ?? this.permissionState,
      currentToken: clearToken ? null : (currentToken ?? this.currentToken),
      initialized: initialized ?? this.initialized,
      syncBusy: syncBusy ?? this.syncBusy,
      promptedAfterFirstOrder:
          promptedAfterFirstOrder ?? this.promptedAfterFirstOrder,
    );
  }

  @override
  List<Object?> get props => <Object?>[
    permissionState,
    currentToken,
    initialized,
    syncBusy,
    promptedAfterFirstOrder,
  ];
}

class NotificationController extends Notifier<NotificationState> {
  static const String _kPromptedFirstOrder = 'eva_push_prompted_v1';
  static const String _kCachedPushToken = 'eva_push_token_v1';
  static const int _kMaxAlertedIds = 50;

  StreamSubscription<IncomingOrderNotification>? _foregroundSub;
  StreamSubscription<IncomingOrderNotification>? _tapSub;
  StreamSubscription<String>? _tokenRefreshSub;

  String? _lastSyncedSignature;
  bool _isOnOrdersTab = false;
  bool _disposed = false;
  final Set<String> _alertedReadyOrderIds = <String>{};

  @override
  NotificationState build() {
    _disposed = false;
    final prefs = ref.watch(sharedPrefsProvider);
    final service = ref.watch(notificationServiceProvider);

    final cachedToken = prefs.getString(_kCachedPushToken);
    final prompted = prefs.getBool(_kPromptedFirstOrder) ?? false;

    ref.listen<(String?, UserRole?)>(
      authProvider.select((AuthState a) => (a.user?.id, a.user?.role)),
      ((String?, UserRole?)? prev, (String?, UserRole?) next) {
        final (String? prevId, UserRole? prevRole) = prev ?? (null, null);
        final (String? userId, UserRole? role) = next;

        final isStudent =
            role == UserRole.student && (userId?.isNotEmpty ?? false);

        if (!isStudent) {
          _lastSyncedSignature = null;
          if (state.currentToken != null) {
            state = state.copyWith(clearToken: true);
          }
          return;
        }

        final userChanged = prevId != userId || prevRole != role;
        if (userChanged &&
            state.permissionState == PushPermissionState.authorized) {
          unawaited(syncTokenWithBackend());
        }
      },
    );

    ref.listen<SocketConnectionPhase>(connectionPhaseProvider, (
      SocketConnectionPhase? prev,
      SocketConnectionPhase next,
    ) {
      final user = ref.read(authProvider).user;
      final isStudent = user != null && user.role == UserRole.student;
      if (isStudent &&
          prev != SocketConnectionPhase.connected &&
          next == SocketConnectionPhase.connected &&
          state.permissionState == PushPermissionState.authorized) {
        unawaited(syncTokenWithBackend(force: true));
      }
    });

    ref.listen<OrderStatusTransition?>(
      studentOrdersProvider.select(
        (StudentOrdersState s) => s.lastStatusTransition,
      ),
      (OrderStatusTransition? prev, OrderStatusTransition? next) {
        if (next == null || next.seq == prev?.seq) {
          return;
        }
        if (next.status == OrderStatus.ready) {
          handleWsOrderReady(
            orderId: next.orderId,
            pickupNumber: next.pickupCode.isNotEmpty
                ? next.pickupCode
                : next.orderNumber,
          );
        } else if (next.status != OrderStatus.delivered) {
          clearOrderReadyAlerted(next.orderId);
        }
      },
    );

    ref.listen<OrderModel?>(
      studentOrdersProvider.select((StudentOrdersState s) => s.lastPlacedOrder),
      (OrderModel? prev, OrderModel? next) {
        if (next != null && next.id != prev?.id) {
          unawaited(promptAfterFirstOrderIfNeeded());
        }
      },
    );

    ref.listen<(String, String?)>(
      appPreferencesProvider.select(
        (AppPreferencesState p) =>
            (p.locale.languageCode, p.customServerOrigin),
      ),
      ((String, String?)? prev, (String, String?) next) {
        if (prev != next &&
            state.permissionState == PushPermissionState.authorized) {
          unawaited(syncTokenWithBackend(force: true));
        }
      },
    );

    ref.onDispose(() {
      _disposed = true;
      unawaited(_foregroundSub?.cancel());
      unawaited(_tapSub?.cancel());
      unawaited(_tokenRefreshSub?.cancel());
    });

    unawaited(Future<void>.microtask(() => _bootstrap(service)));

    return NotificationState(
      permissionState: PushPermissionState.unknown,
      currentToken: (cachedToken != null && cachedToken.isNotEmpty)
          ? cachedToken
          : null,
      initialized: false,
      syncBusy: false,
      promptedAfterFirstOrder: prompted,
    );
  }

  Future<void> _bootstrap(NotificationService service) async {
    if (_disposed) {
      return;
    }
    await service.initialize();
    if (_disposed) {
      return;
    }

    final perm = await service.getPermissionState();
    if (_disposed) {
      return;
    }

    state = state.copyWith(permissionState: perm, initialized: true);

    unawaited(_foregroundSub?.cancel());
    _foregroundSub = service.foregroundMessages.listen(_handleForegroundPush);

    unawaited(_tapSub?.cancel());
    _tapSub = service.notificationTaps.listen(_handleNotificationTap);

    unawaited(_tokenRefreshSub?.cancel());
    _tokenRefreshSub = service.tokenRefreshes.listen((String newToken) {
      if (_disposed) {
        return;
      }
      unawaited(syncTokenWithBackend(force: true, tokenOverride: newToken));
    });

    final initialTap = await service.getInitialTap();
    if (!_disposed && initialTap != null) {
      _handleNotificationTap(initialTap);
    }

    if (!_disposed && perm == PushPermissionState.authorized) {
      await syncTokenWithBackend();
    }
  }

  void setViewingOrdersTab(bool viewing) {
    _isOnOrdersTab = viewing;
  }

  bool claimOrderReadyAlert(String orderId) {
    final cleaned = orderId.trim();
    if (cleaned.isEmpty) {
      return true;
    }
    if (_alertedReadyOrderIds.contains(cleaned)) {
      return false;
    }
    if (_alertedReadyOrderIds.length >= _kMaxAlertedIds) {
      _alertedReadyOrderIds.remove(_alertedReadyOrderIds.first);
    }
    _alertedReadyOrderIds.add(cleaned);
    return true;
  }

  void clearOrderReadyAlerted(String orderId) {
    final cleaned = orderId.trim();
    if (cleaned.isNotEmpty) {
      _alertedReadyOrderIds.remove(cleaned);
    }
  }

  Future<PushPermissionState> requestPermissionAndSync() async {
    final service = ref.read(notificationServiceProvider);
    if (!service.isSupported) {
      state = state.copyWith(
        permissionState: PushPermissionState.unsupported,
        syncBusy: false,
      );
      return PushPermissionState.unsupported;
    }

    state = state.copyWith(syncBusy: true);
    final perm = await service.requestPermission();
    if (_disposed) {
      return perm;
    }

    state = state.copyWith(permissionState: perm, syncBusy: false);
    if (perm == PushPermissionState.authorized) {
      await syncTokenWithBackend(force: true);
    }
    return perm;
  }

  Future<void> promptAfterFirstOrderIfNeeded() async {
    if (_disposed) {
      return;
    }
    final user = ref.read(authProvider).user;
    if (user == null || user.role != UserRole.student) {
      return;
    }

    final service = ref.read(notificationServiceProvider);
    if (!service.isSupported) {
      return;
    }

    if (state.promptedAfterFirstOrder) {
      return;
    }
    if (state.permissionState == PushPermissionState.authorized ||
        state.permissionState == PushPermissionState.permanentlyDenied ||
        state.permissionState == PushPermissionState.unsupported) {
      return;
    }

    final prefs = ref.read(sharedPrefsProvider);
    await prefs.setBool(_kPromptedFirstOrder, true);
    if (_disposed) {
      return;
    }
    state = state.copyWith(promptedAfterFirstOrder: true);

    await requestPermissionAndSync();
  }

  Future<bool> syncTokenWithBackend({
    bool force = false,
    String? tokenOverride,
  }) async {
    if (_disposed) {
      return false;
    }
    final service = ref.read(notificationServiceProvider);
    final platform = service.platformName;
    if (!service.isSupported || platform == null) {
      return false;
    }
    if (state.permissionState != PushPermissionState.authorized) {
      return false;
    }

    final user = ref.read(authProvider).user;
    if (user == null || user.role != UserRole.student) {
      return false;
    }

    final token = (tokenOverride ?? await service.getToken())?.trim();
    if (_disposed || token == null || token.isEmpty) {
      return false;
    }

    final locale = ref.read(appPreferencesProvider).locale.languageCode;
    final origin = ref.read(serverConfigProvider).httpBaseUrl;
    final signature = '${user.id}|$token|$locale|$origin';
    if (!force && _lastSyncedSignature == signature) {
      return true;
    }

    final prefs = ref.read(sharedPrefsProvider);
    await prefs.setString(_kCachedPushToken, token);
    if (_disposed) {
      return false;
    }
    state = state.copyWith(currentToken: token);

    try {
      await ref
          .read(apiClientProvider)
          .registerPushToken(
            token: token,
            platform: platform,
            locale: locale,
          );
      if (!_disposed) {
        _lastSyncedSignature = signature;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  void handleWsOrderReady({
    required String orderId,
    required String pickupNumber,
  }) {
    if (_disposed) {
      return;
    }
    if (!claimOrderReadyAlert(orderId)) {
      return;
    }

    final i18n = ref.read(i18nProvider);
    final body = i18n.t(
      'order_ready_toast',
      <String, String>{'num': pickupNumber},
    );
    final title = i18n.t('order_ready_alerts_title');

    ref
        .read(uiNoticeProvider.notifier)
        .show(body, isCelebration: true, orderId: orderId);

    if (!_isOnOrdersTab &&
        state.permissionState == PushPermissionState.authorized) {
      unawaited(
        ref
            .read(notificationServiceProvider)
            .showLocalOrderReadyNotification(
              orderId: orderId,
              title: title,
              body: body,
            ),
      );
    }
  }

  void _handleForegroundPush(IncomingOrderNotification msg) {
    if (_disposed) {
      return;
    }
    if (msg.type != 'order_ready') {
      return;
    }
    if (!claimOrderReadyAlert(msg.orderId)) {
      return;
    }

    if (ref.read(authProvider).isAuthenticated) {
      unawaited(ref.read(studentOrdersProvider.notifier).loadInitial());
    }

    final i18n = ref.read(i18nProvider);
    final fallbackPickup = msg.pickupNumber.isNotEmpty
        ? msg.pickupNumber
        : msg.orderId;
    final body = (msg.body != null && msg.body!.trim().isNotEmpty)
        ? msg.body!.trim()
        : i18n.t(
            'order_ready_toast',
            <String, String>{'num': fallbackPickup},
          );
    final title = (msg.title != null && msg.title!.trim().isNotEmpty)
        ? msg.title!.trim()
        : i18n.t('order_ready_alerts_title');

    ref
        .read(uiNoticeProvider.notifier)
        .show(body, isCelebration: true, orderId: msg.orderId);

    if (!_isOnOrdersTab) {
      unawaited(
        ref
            .read(notificationServiceProvider)
            .showLocalOrderReadyNotification(
              orderId: msg.orderId,
              title: title,
              body: body,
              route: msg.route,
            ),
      );
    }
  }

  void _handleNotificationTap(IncomingOrderNotification tap) {
    if (_disposed) {
      return;
    }
    ref.read(pendingDeepLinkProvider.notifier).setPending(tap.targetLocation);

    final user = ref.read(authProvider).user;
    if (user != null && user.role == UserRole.student) {
      unawaited(ref.read(studentOrdersProvider.notifier).loadInitial());
    }
  }
}

final notificationControllerProvider =
    NotifierProvider<NotificationController, NotificationState>(
      NotificationController.new,
    );
