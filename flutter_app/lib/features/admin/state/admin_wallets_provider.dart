import 'dart:async';

import 'package:equatable/equatable.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../../../core/localization/eva_i18n.dart';
import '../../../core/models/domain_models.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/eva_realtime_client.dart';
import '../../../core/state/app_preferences_provider.dart';
import '../../../core/state/network_providers.dart';
import '../../../core/state/ui_notice_provider.dart';
import '../../auth/state/auth_provider.dart';
import '../../catalog/state/catalog_provider.dart';
import '../../student/state/student_wallet_provider.dart';

class AdminWalletsState extends Equatable {
  const AdminWalletsState({
    this.page = AdminWalletsPage.empty,
    this.currentOffset = 0,
    this.query = '',
    this.isLoading = false,
    this.isAdjusting = false,
    this.adjustingUserId,
    this.error,
  });

  final AdminWalletsPage page;
  final int currentOffset;
  final String query;
  final bool isLoading;
  final bool isAdjusting;
  final String? adjustingUserId;
  final String? error;

  AdminWalletsState copyWith({
    AdminWalletsPage? page,
    int? currentOffset,
    String? query,
    bool? isLoading,
    bool? isAdjusting,
    Object? adjustingUserId = _sentinel,
    Object? error = _sentinel,
  }) {
    return AdminWalletsState(
      page: page ?? this.page,
      currentOffset: currentOffset ?? this.currentOffset,
      query: query ?? this.query,
      isLoading: isLoading ?? this.isLoading,
      isAdjusting: isAdjusting ?? this.isAdjusting,
      adjustingUserId: adjustingUserId == _sentinel
          ? this.adjustingUserId
          : adjustingUserId as String?,
      error: error == _sentinel ? this.error : error as String?,
    );
  }

  @override
  List<Object?> get props => <Object?>[
    page,
    currentOffset,
    query,
    isLoading,
    isAdjusting,
    adjustingUserId,
    error,
  ];
}

class AdminWalletsNotifier extends Notifier<AdminWalletsState> {
  static const Uuid _uuid = Uuid();

  StreamSubscription<RealtimeEnvelope>? _wsSub;
  int _epoch = 0;

  @override
  AdminWalletsState build() {
    final isAdmin = ref.watch(
      authProvider.select((AuthState s) => s.isAdmin),
    );
    final realtime = ref.watch(realtimeClientProvider);

    unawaited(_wsSub?.cancel());
    _wsSub = realtime.events.listen((RealtimeEnvelope envelope) {
      if (!ref.mounted) {
        return;
      }
      if (envelope.event == 'admin.wallet_adjusted' &&
          ref.read(authProvider).isAdmin) {
        unawaited(loadPage(query: state.query, offset: state.currentOffset));
      }
    });

    ref.onDispose(() {
      unawaited(_wsSub?.cancel());
      _wsSub = null;
    });

    if (!isAdmin) {
      return const AdminWalletsState();
    }

    unawaited(Future<void>.microtask(() => loadPage()));
    return const AdminWalletsState(isLoading: true);
  }

  Future<void> loadPage({
    String? query,
    int offset = 0,
    int limit = 20,
    int txLimit = 20,
  }) async {
    if (!ref.mounted) {
      return;
    }
    if (!ref.read(authProvider).isAdmin) {
      state = const AdminWalletsState();
      return;
    }

    final resolvedQuery = (query ?? state.query).trim();
    final epoch = ++_epoch;

    state = state.copyWith(
      query: resolvedQuery,
      currentOffset: offset,
      isLoading: true,
      error: null,
    );

    try {
      final result = await ref
          .read(apiClientProvider)
          .getAdminWallets(
            query: resolvedQuery.isEmpty ? null : resolvedQuery,
            limit: limit,
            offset: offset,
            txLimit: txLimit,
          );
      if (!ref.mounted || epoch != _epoch) {
        return;
      }
      state = state.copyWith(
        page: result,
        currentOffset: result.offset,
        isLoading: false,
        error: null,
      );
    } on ApiException catch (err) {
      if (!ref.mounted || epoch != _epoch) {
        return;
      }
      state = state.copyWith(isLoading: false, error: _localizeError(err));
    } catch (err) {
      if (!ref.mounted || epoch != _epoch) {
        return;
      }
      state = state.copyWith(isLoading: false, error: err.toString());
    }
  }

  Future<AdjustWalletResult> adjustWallet({
    required String userId,
    required WalletAdjustMode mode,
    required int amountMinor,
    required String reason,
    String? idempotencyKey,
  }) async {
    state = state.copyWith(
      isAdjusting: true,
      adjustingUserId: userId,
      error: null,
    );

    try {
      final result = await ref
          .read(apiClientProvider)
          .adjustWallet(
            userId: userId,
            mode: mode,
            amountMinor: amountMinor,
            reason: reason,
            idempotencyKey: idempotencyKey ?? _uuid.v4(),
          );
      if (!ref.mounted) {
        return result;
      }

      final updatedUsers = state.page.users
          .map(
            (AdminWalletUserSummary u) =>
                u.id == result.user.id ? result.user : u,
          )
          .toList(growable: false);
      final updatedTx = <WalletTransactionItem>[
        result.transaction,
        ...state.page.recentTransactions.where(
          (WalletTransactionItem t) => t.id != result.transaction.id,
        ),
      ].take(20).toList(growable: false);

      state = state.copyWith(
        page: AdminWalletsPage(
          users: updatedUsers,
          recentTransactions: updatedTx,
          totalUsers: state.page.totalUsers,
          totalAccounts: state.page.totalAccounts,
          limit: state.page.limit,
          offset: state.page.offset,
          hasMore: state.page.hasMore,
          query: state.page.query,
        ),
        isAdjusting: false,
        adjustingUserId: null,
      );

      final authUser = ref.read(authProvider).user;
      if (authUser != null && authUser.id == result.user.id) {
        ref
            .read(authProvider.notifier)
            .applyWalletBalanceMinor(result.user.balanceMinor);
        unawaited(ref.read(studentWalletProvider.notifier).loadInitial());
      }

      return result;
    } on ApiException catch (err) {
      if (ref.mounted) {
        final msg = _localizeError(err);
        state = state.copyWith(
          isAdjusting: false,
          adjustingUserId: null,
          error: msg,
        );
        ref.read(uiNoticeProvider.notifier).show(msg, isError: true);
      }
      rethrow;
    } catch (err) {
      if (ref.mounted) {
        state = state.copyWith(
          isAdjusting: false,
          adjustingUserId: null,
          error: err.toString(),
        );
        ref.read(uiNoticeProvider.notifier).show(err.toString(), isError: true);
      }
      rethrow;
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

final adminWalletsProvider =
    NotifierProvider<AdminWalletsNotifier, AdminWalletsState>(
      AdminWalletsNotifier.new,
    );

const Object _sentinel = Object();
