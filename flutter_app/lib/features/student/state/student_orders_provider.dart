import 'dart:async';

import 'package:equatable/equatable.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/localization/eva_i18n.dart';
import '../../../core/models/domain_models.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/eva_realtime_client.dart';
import '../../../core/state/app_preferences_provider.dart';
import '../../../core/state/network_providers.dart';
import '../../../core/state/ui_notice_provider.dart';
import '../../auth/state/auth_provider.dart';
import '../../catalog/state/catalog_provider.dart';
import 'student_wallet_provider.dart';

class OrderStatusTransition extends Equatable {
  const OrderStatusTransition({
    required this.orderId,
    required this.orderNumber,
    required this.pickupCode,
    required this.status,
    required this.seq,
  });

  final String orderId;
  final String orderNumber;
  final String pickupCode;
  final OrderStatus status;
  final int seq;

  @override
  List<Object?> get props => <Object?>[
    orderId,
    orderNumber,
    pickupCode,
    status,
    seq,
  ];
}

class StudentOrdersState extends Equatable {
  const StudentOrdersState({
    this.orders = const <OrderModel>[],
    this.nextCursor,
    this.hasMore = false,
    this.isLoading = false,
    this.isLoadingMore = false,
    this.isMutating = false,
    this.lastPlacedOrder,
    this.lastStatusTransition,
    this.error,
  });

  final List<OrderModel> orders;
  final String? nextCursor;
  final bool hasMore;
  final bool isLoading;
  final bool isLoadingMore;
  final bool isMutating;
  final OrderModel? lastPlacedOrder;
  final OrderStatusTransition? lastStatusTransition;
  final String? error;

  List<OrderModel> get liveOrders => orders
      .where((OrderModel o) => o.status.isLive)
      .toList(growable: false);

  List<OrderModel> get pastOrders => orders
      .where((OrderModel o) => o.status.isTerminal)
      .toList(growable: false);

  StudentOrdersState copyWith({
    List<OrderModel>? orders,
    Object? nextCursor = _sentinel,
    bool? hasMore,
    bool? isLoading,
    bool? isLoadingMore,
    bool? isMutating,
    Object? lastPlacedOrder = _sentinel,
    Object? lastStatusTransition = _sentinel,
    Object? error = _sentinel,
  }) {
    return StudentOrdersState(
      orders: orders ?? this.orders,
      nextCursor: nextCursor == _sentinel
          ? this.nextCursor
          : nextCursor as String?,
      hasMore: hasMore ?? this.hasMore,
      isLoading: isLoading ?? this.isLoading,
      isLoadingMore: isLoadingMore ?? this.isLoadingMore,
      isMutating: isMutating ?? this.isMutating,
      lastPlacedOrder: lastPlacedOrder == _sentinel
          ? this.lastPlacedOrder
          : lastPlacedOrder as OrderModel?,
      lastStatusTransition: lastStatusTransition == _sentinel
          ? this.lastStatusTransition
          : lastStatusTransition as OrderStatusTransition?,
      error: error == _sentinel ? this.error : error as String?,
    );
  }

  @override
  List<Object?> get props => <Object?>[
    orders,
    nextCursor,
    hasMore,
    isLoading,
    isLoadingMore,
    isMutating,
    lastPlacedOrder,
    lastStatusTransition,
    error,
  ];
}

class StudentOrdersNotifier extends Notifier<StudentOrdersState> {
  StreamSubscription<RealtimeEnvelope>? _wsSub;
  StreamSubscription<void>? _reconnectSub;
  int _epoch = 0;
  int _transitionSeq = 1;
  String? _lastAuthUserId;

  @override
  StudentOrdersState build() {
    final userId = ref.watch(
      authProvider.select((AuthState s) => s.user?.id),
    );
    final realtime = ref.watch(realtimeClientProvider);

    unawaited(_wsSub?.cancel());
    _wsSub = realtime.events.listen((RealtimeEnvelope envelope) {
      if (!ref.mounted) {
        return;
      }
      _handleRealtimeEvent(envelope);
    });

    unawaited(_reconnectSub?.cancel());
    _reconnectSub = realtime.reconnectedStream.listen((_) {
      if (!ref.mounted) {
        return;
      }
      if (ref.read(authProvider).user != null) {
        unawaited(loadInitial());
      }
    });

    ref.onDispose(() {
      unawaited(_wsSub?.cancel());
      _wsSub = null;
      unawaited(_reconnectSub?.cancel());
      _reconnectSub = null;
    });

    final previousUserId = _lastAuthUserId;
    _lastAuthUserId = userId;

    if (userId != null && userId.isNotEmpty) {
      unawaited(Future<void>.microtask(loadInitial));
      return const StudentOrdersState(isLoading: true);
    }

    if (previousUserId != null && previousUserId.isNotEmpty) {
      return const StudentOrdersState();
    }

    return const StudentOrdersState();
  }

  void _handleRealtimeEvent(RealtimeEnvelope envelope) {
    if (!ref.mounted) {
      return;
    }
    switch (envelope.event) {
      case 'order.created':
        if (ref.read(authProvider).user != null) {
          unawaited(loadInitial());
        }
      case 'order.status_changed':
        final orderId = asString(envelope.data['orderId']);
        if (orderId.isEmpty) {
          return;
        }
        final nextStatus = OrderStatus.fromJson(envelope.data['status']);
        final updatedAt = asString(
          envelope.data['updatedAt'],
          DateTime.now().toUtc().toIso8601String(),
        );
        final orderNumber = asString(envelope.data['orderNumber']);
        final wsPickupSeq = asInt(envelope.data['pickupSequence']);

        var found = false;
        var resolvedNumber = orderNumber;
        var resolvedPickupCode = wsPickupSeq > 0
            ? OrderModel.formatPickupCode(wsPickupSeq)
            : orderNumber;
        final updatedOrders = state.orders
            .map((OrderModel existing) {
              if (existing.id != orderId) {
                return existing;
              }
              found = true;
              resolvedNumber = existing.orderNumber.isNotEmpty
                  ? existing.orderNumber
                  : orderNumber;
              resolvedPickupCode = existing.pickupCode.isNotEmpty
                  ? existing.pickupCode
                  : resolvedPickupCode;
              return existing.copyWith(
                status: nextStatus,
                updatedAt: updatedAt,
              );
            })
            .toList(growable: false);

        final transition = OrderStatusTransition(
          orderId: orderId,
          orderNumber: resolvedNumber,
          pickupCode: resolvedPickupCode,
          status: nextStatus,
          seq: _transitionSeq++,
        );

        state = state.copyWith(
          orders: found ? updatedOrders : state.orders,
          lastStatusTransition: transition,
        );

        if (!found && ref.read(authProvider).user != null) {
          unawaited(loadInitial());
        } else if (nextStatus == OrderStatus.cancelled &&
            ref.read(authProvider).user != null) {
          unawaited(ref.read(authProvider.notifier).refreshProfile());
          unawaited(ref.read(studentWalletProvider.notifier).loadInitial());
        }
      default:
        break;
    }
  }

  Future<void> loadInitial() async {
    if (!ref.mounted) {
      return;
    }
    final user = ref.read(authProvider).user;
    if (user == null) {
      state = state.copyWith(isLoading: false);
      return;
    }

    final epoch = ++_epoch;
    state = state.copyWith(isLoading: state.orders.isEmpty, error: null);
    try {
      final page = await ref.read(apiClientProvider).getMyOrders(limit: 20);
      if (!ref.mounted || epoch != _epoch) {
        return;
      }
      state = state.copyWith(
        orders: page.data,
        nextCursor: page.meta.nextCursor,
        hasMore: page.meta.hasMore,
        isLoading: false,
        isLoadingMore: false,
        error: null,
      );
    } on ApiException catch (err) {
      if (!ref.mounted || epoch != _epoch) {
        return;
      }
      state = state.copyWith(
        isLoading: false,
        isLoadingMore: false,
        error: _localizeError(err),
      );
    } catch (err) {
      if (!ref.mounted || epoch != _epoch) {
        return;
      }
      state = state.copyWith(
        isLoading: false,
        isLoadingMore: false,
        error: err.toString(),
      );
    }
  }

  Future<void> loadMore() async {
    if (!ref.mounted) {
      return;
    }
    final cursor = state.nextCursor;
    if (ref.read(authProvider).user == null ||
        !state.hasMore ||
        cursor == null ||
        cursor.isEmpty ||
        state.isLoadingMore) {
      return;
    }

    final epoch = _epoch;
    state = state.copyWith(isLoadingMore: true, error: null);
    try {
      final page = await ref
          .read(apiClientProvider)
          .getMyOrders(limit: 20, cursor: cursor);
      if (!ref.mounted || epoch != _epoch) {
        return;
      }
      final existingIds = state.orders.map((OrderModel o) => o.id).toSet();
      final combined = <OrderModel>[
        ...state.orders,
        ...page.data.where((OrderModel o) => !existingIds.contains(o.id)),
      ];
      state = state.copyWith(
        orders: combined,
        nextCursor: page.meta.nextCursor,
        hasMore: page.meta.hasMore,
        isLoadingMore: false,
      );
    } on ApiException catch (err) {
      if (!ref.mounted || epoch != _epoch) {
        return;
      }
      state = state.copyWith(isLoadingMore: false, error: _localizeError(err));
    } catch (err) {
      if (!ref.mounted || epoch != _epoch) {
        return;
      }
      state = state.copyWith(isLoadingMore: false, error: err.toString());
    }
  }

  Future<OrderModel> cancelOrder(String orderId, {String? reason}) async {
    state = state.copyWith(isMutating: true, error: null);
    try {
      final updated = await ref
          .read(apiClientProvider)
          .cancelOrder(orderId, reason: reason);
      if (!ref.mounted) {
        return updated;
      }
      final nextOrders = state.orders
          .map((OrderModel o) => o.id == updated.id ? updated : o)
          .toList(growable: false);
      state = state.copyWith(orders: nextOrders, isMutating: false);

      if (updated.paymentMethod == PaymentMethod.wallet) {
        unawaited(ref.read(authProvider.notifier).refreshProfile());
        unawaited(ref.read(studentWalletProvider.notifier).loadInitial());
      }
      unawaited(ref.read(catalogProvider.notifier).refreshBootstrap());
      return updated;
    } on ApiException catch (err) {
      if (ref.mounted) {
        final msg = _localizeError(err);
        state = state.copyWith(isMutating: false, error: msg);
        ref.read(uiNoticeProvider.notifier).show(msg, isError: true);
      }
      rethrow;
    } catch (err) {
      if (ref.mounted) {
        state = state.copyWith(isMutating: false, error: err.toString());
        ref.read(uiNoticeProvider.notifier).show(err.toString(), isError: true);
      }
      rethrow;
    }
  }

  void recordPlacedOrder(OrderModel order) {
    final existingIndex = state.orders.indexWhere(
      (OrderModel o) => o.id == order.id,
    );
    final updatedList = existingIndex >= 0
        ? state.orders
              .map((OrderModel o) => o.id == order.id ? order : o)
              .toList(growable: false)
        : <OrderModel>[order, ...state.orders];
    state = state.copyWith(orders: updatedList, lastPlacedOrder: order);
  }

  void clearLastPlacedOrder() {
    if (state.lastPlacedOrder != null) {
      state = state.copyWith(lastPlacedOrder: null);
    }
  }

  void clearLastStatusTransition() {
    if (state.lastStatusTransition != null) {
      state = state.copyWith(lastStatusTransition: null);
    }
  }

  String _localizeError(ApiException err) {
    final lang = ref.read(appPreferencesProvider).locale.languageCode;
    final translations = ref.read(catalogProvider).translations;
    final cms = translations.map(
      (String k, TranslationPair v) =>
          MapEntry<String, Map<String, String>>(k, <String, String>{
            'en': v.en,
            'ar': v.ar,
          }),
    );
    return localizeApiError(
      err,
      EvaTranslator(langCode: lang, cmsTranslations: cms),
    );
  }
}

final studentOrdersProvider =
    NotifierProvider<StudentOrdersNotifier, StudentOrdersState>(
      StudentOrdersNotifier.new,
    );

const Object _sentinel = Object();
