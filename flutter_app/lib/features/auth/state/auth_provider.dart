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
import '../../catalog/state/catalog_provider.dart';

class AuthState extends Equatable {
  const AuthState({
    this.user,
    this.isGuest = false,
    this.isHydrating = true,
    this.isSubmitting = false,
    this.authError,
  });

  final UserProfile? user;
  final bool isGuest;
  final bool isHydrating;
  final bool isSubmitting;
  final String? authError;

  UserRole? get role => user?.role;
  bool get isAuthenticated => user != null;
  bool get isAdmin => user?.isAdmin ?? false;
  bool get isStaff => user?.isStaff ?? false;
  bool get isOperator => user?.isOperator ?? false;

  AuthState copyWith({
    Object? user = _sentinel,
    bool? isGuest,
    bool? isHydrating,
    bool? isSubmitting,
    Object? authError = _sentinel,
  }) {
    return AuthState(
      user: user == _sentinel ? this.user : user as UserProfile?,
      isGuest: isGuest ?? this.isGuest,
      isHydrating: isHydrating ?? this.isHydrating,
      isSubmitting: isSubmitting ?? this.isSubmitting,
      authError: authError == _sentinel
          ? this.authError
          : authError as String?,
    );
  }

  @override
  List<Object?> get props => <Object?>[
    user,
    isGuest,
    isHydrating,
    isSubmitting,
    authError,
  ];
}

class AuthNotifier extends Notifier<AuthState> {
  static const String _kLegacySavedSessionKey = 'eva_saved_session_v2';

  StreamSubscription<void>? _sessionExpiredSub;
  StreamSubscription<RealtimeEnvelope>? _wsSub;
  int _sessionEpoch = 0;

  @override
  AuthState build() {
    final prefs = ref.watch(sharedPrefsProvider);
    if (prefs.containsKey(_kLegacySavedSessionKey)) {
      // Remove legacy plaintext SharedPreferences session tokens cleanly.
      unawaited(prefs.remove(_kLegacySavedSessionKey));
    }

    final api = ref.watch(apiClientProvider);
    final realtime = ref.watch(realtimeClientProvider);

    unawaited(_sessionExpiredSub?.cancel());
    _sessionExpiredSub = api.onSessionExpired.listen((_) {
      if (!ref.mounted) {
        return;
      }
      _sessionEpoch += 1;
      final hadUser = state.user != null;
      state = const AuthState(isHydrating: false);
      if (hadUser) {
        final msg = _translate('err_session_expired');
        ref.read(uiNoticeProvider.notifier).show(msg, isError: true);
      }
    });

    unawaited(_wsSub?.cancel());
    _wsSub = realtime.events.listen((RealtimeEnvelope envelope) {
      if (!ref.mounted) {
        return;
      }
      _handleRealtimeEvent(envelope);
    });

    ref.listen<String?>(
      appPreferencesProvider.select(
        (AppPreferencesState s) => s.customServerOrigin,
      ),
      (String? previous, String? next) {
        if (previous != next) {
          unawaited(_handleServerOriginChanged());
        }
      },
    );

    ref.onDispose(() {
      unawaited(_sessionExpiredSub?.cancel());
      _sessionExpiredSub = null;
      unawaited(_wsSub?.cancel());
      _wsSub = null;
    });

    unawaited(Future<void>.microtask(_hydrateSession));
    return const AuthState(isHydrating: true);
  }

  Future<void> _hydrateSession() async {
    final epoch = _sessionEpoch;
    final api = ref.read(apiClientProvider);
    final realtime = ref.read(realtimeClientProvider);

    try {
      final tokens = await api.getCurrentTokens();
      if (!ref.mounted || epoch != _sessionEpoch) {
        return;
      }
      if (tokens == null ||
          (tokens.accessToken.isEmpty && tokens.refreshToken.isEmpty)) {
        state = state.copyWith(user: null, isHydrating: false, authError: null);
        return;
      }

      final profile = await api.getMe();
      if (!ref.mounted || epoch != _sessionEpoch) {
        return;
      }
      final latestTokens = await api.getCurrentTokens();
      if (!ref.mounted || epoch != _sessionEpoch) {
        return;
      }
      if (latestTokens != null && latestTokens.accessToken.isNotEmpty) {
        unawaited(realtime.authenticate(latestTokens.accessToken));
      }
      state = AuthState(user: profile, isHydrating: false);
    } on ApiException catch (err) {
      if (!ref.mounted || epoch != _sessionEpoch) {
        return;
      }
      if (err.statusCode == 401 || err.statusCode == 403) {
        await api.clearTokens();
        if (!ref.mounted || epoch != _sessionEpoch) {
          return;
        }
        state = const AuthState(isHydrating: false);
      } else {
        state = state.copyWith(isHydrating: false);
      }
    } catch (_) {
      if (ref.mounted && epoch == _sessionEpoch) {
        state = state.copyWith(isHydrating: false);
      }
    }
  }

  Future<void> _handleServerOriginChanged() async {
    _sessionEpoch += 1;
    final api = ref.read(apiClientProvider);
    final realtime = ref.read(realtimeClientProvider);
    await api.clearTokens();
    if (!ref.mounted) {
      return;
    }
    state = const AuthState(isHydrating: false);
    realtime.reconnectNow();
    unawaited(
      ref
          .read(catalogProvider.notifier)
          .refreshBootstrap(force: true, clearEtag: true),
    );
  }

  void _handleRealtimeEvent(RealtimeEnvelope envelope) {
    if (envelope.event != 'wallet.balance_changed') {
      return;
    }
    final user = state.user;
    if (user == null) {
      return;
    }
    final targetUserId = asString(envelope.data['userId']);
    if (targetUserId != user.id) {
      return;
    }
    final balanceMinor = envelope.data.containsKey('balanceMinor')
        ? asInt(envelope.data['balanceMinor'])
        : toMinorUnits(asDouble(envelope.data['balance']));
    applyWalletBalanceMinor(balanceMinor);
  }

  Future<UserProfile> login({
    required String email,
    required String password,
  }) async {
    final epoch = ++_sessionEpoch;
    state = state.copyWith(isSubmitting: true, authError: null);
    final api = ref.read(apiClientProvider);
    final realtime = ref.read(realtimeClientProvider);

    try {
      final session = await api.login(email: email, password: password);
      if (ref.mounted && epoch == _sessionEpoch) {
        state = AuthState(
          user: session.user,
          isGuest: false,
          isHydrating: false,
          isSubmitting: false,
        );
        unawaited(realtime.authenticate(session.tokens.accessToken));
      }
      return session.user;
    } on ApiException catch (err) {
      if (ref.mounted && epoch == _sessionEpoch) {
        final localized = _localizeApiError(err);
        state = state.copyWith(isSubmitting: false, authError: localized);
      }
      rethrow;
    } catch (err) {
      if (ref.mounted && epoch == _sessionEpoch) {
        state = state.copyWith(
          isSubmitting: false,
          authError: err.toString(),
        );
      }
      rethrow;
    }
  }

  Future<UserProfile> register({
    required String email,
    required String password,
    String profilePic = 'pic2',
  }) async {
    final epoch = ++_sessionEpoch;
    state = state.copyWith(isSubmitting: true, authError: null);
    final api = ref.read(apiClientProvider);
    final realtime = ref.read(realtimeClientProvider);

    try {
      final session = await api.register(
        email: email,
        password: password,
        profilePic: profilePic,
      );
      if (ref.mounted && epoch == _sessionEpoch) {
        state = AuthState(
          user: session.user,
          isGuest: false,
          isHydrating: false,
          isSubmitting: false,
        );
        unawaited(realtime.authenticate(session.tokens.accessToken));
      }
      return session.user;
    } on ApiException catch (err) {
      if (ref.mounted && epoch == _sessionEpoch) {
        final localized = _localizeApiError(err);
        state = state.copyWith(isSubmitting: false, authError: localized);
      }
      rethrow;
    } catch (err) {
      if (ref.mounted && epoch == _sessionEpoch) {
        state = state.copyWith(
          isSubmitting: false,
          authError: err.toString(),
        );
      }
      rethrow;
    }
  }

  Future<void> logout({bool allDevices = false}) async {
    _sessionEpoch += 1;
    final api = ref.read(apiClientProvider);
    final prefs = ref.read(sharedPrefsProvider);
    state = state.copyWith(isSubmitting: true, authError: null);

    final cachedPushToken = prefs.getString('eva_push_token_v1')?.trim();
    if (cachedPushToken != null && cachedPushToken.isNotEmpty) {
      unawaited(prefs.remove('eva_push_token_v1'));
      try {
        await api.unregisterPushToken(token: cachedPushToken);
      } catch (_) {
        // Best-effort token cleanup before revoking refresh session.
      }
    }

    try {
      await api.logout(allDevices: allDevices);
    } catch (_) {
      // Clear local state regardless of transient network failure.
      await api.clearTokens();
    } finally {
      if (ref.mounted) {
        state = const AuthState(isHydrating: false);
      }
    }
  }

  Future<UserProfile?> refreshProfile() async {
    if (!ref.mounted || state.user == null) {
      return ref.mounted ? state.user : null;
    }
    try {
      final profile = await ref.read(apiClientProvider).getMe();
      if (!ref.mounted) {
        return profile;
      }
      state = state.copyWith(user: profile, isHydrating: false);
      return profile;
    } catch (_) {
      return ref.mounted ? state.user : null;
    }
  }

  Future<UpdateMeResult> updateProfile({
    String? profilePic,
    String? currentPassword,
    String? newPassword,
  }) async {
    state = state.copyWith(isSubmitting: true, authError: null);
    try {
      final res = await ref
          .read(apiClientProvider)
          .updateMe(
            profilePic: profilePic,
            currentPassword: currentPassword,
            newPassword: newPassword,
          );
      if (ref.mounted) {
        state = state.copyWith(
          user: res.user,
          isSubmitting: false,
          authError: null,
        );
      }
      return res;
    } on ApiException catch (err) {
      if (ref.mounted) {
        final msg = _localizeApiError(err);
        state = state.copyWith(isSubmitting: false, authError: msg);
      }
      rethrow;
    } catch (err) {
      if (ref.mounted) {
        state = state.copyWith(isSubmitting: false, authError: err.toString());
      }
      rethrow;
    }
  }

  void applyWalletBalanceMinor(int balanceMinor) {
    final user = state.user;
    if (user == null) {
      return;
    }
    state = state.copyWith(
      user: user.copyWith(
        balanceMinor: balanceMinor,
        balance: fromMinorUnits(balanceMinor),
      ),
    );
  }

  void enterGuestMode() {
    state = const AuthState(isGuest: true, isHydrating: false);
  }

  void exitGuestMode() {
    state = const AuthState(isGuest: false, isHydrating: false);
  }

  void clearError() {
    if (state.authError != null) {
      state = state.copyWith(authError: null);
    }
  }

  EvaTranslator _translator() {
    final lang = ref.read(appPreferencesProvider).locale.languageCode;
    final translations = ref.read(catalogProvider).translations;
    final cms = translations.map(
      (String k, TranslationPair v) =>
          MapEntry<String, Map<String, String>>(k, <String, String>{
            'en': v.en,
            'ar': v.ar,
          }),
    );
    return EvaTranslator(langCode: lang, cmsTranslations: cms);
  }

  String _translate(String key) => _translator().t(key);
  String _localizeApiError(ApiException err) =>
      localizeApiError(err, _translator());
}

final authProvider = NotifierProvider<AuthNotifier, AuthState>(
  AuthNotifier.new,
);

const Object _sentinel = Object();
