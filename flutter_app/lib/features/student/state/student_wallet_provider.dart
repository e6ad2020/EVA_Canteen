import 'dart:async';

import 'package:equatable/equatable.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/localization/eva_i18n.dart';
import '../../../core/models/domain_models.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/eva_realtime_client.dart';
import '../../../core/state/app_preferences_provider.dart';
import '../../../core/state/network_providers.dart';
import '../../auth/state/auth_provider.dart';
import '../../catalog/state/catalog_provider.dart';

class StudentWalletState extends Equatable {
  const StudentWalletState({
    this.balanceMinor = 0,
    this.balance = 0.0,
    this.updatedAt = '',
    this.transactions = const <WalletTransactionItem>[],
    this.nextCursor,
    this.hasMore = false,
    this.isLoading = false,
    this.isLoadingMore = false,
    this.error,
  });

  final int balanceMinor;
  final double balance;
  final String updatedAt;
  final List<WalletTransactionItem> transactions;
  final String? nextCursor;
  final bool hasMore;
  final bool isLoading;
  final bool isLoadingMore;
  final String? error;

  StudentWalletState copyWith({
    int? balanceMinor,
    double? balance,
    String? updatedAt,
    List<WalletTransactionItem>? transactions,
    Object? nextCursor = _sentinel,
    bool? hasMore,
    bool? isLoading,
    bool? isLoadingMore,
    Object? error = _sentinel,
  }) {
    return StudentWalletState(
      balanceMinor: balanceMinor ?? this.balanceMinor,
      balance: balance ?? this.balance,
      updatedAt: updatedAt ?? this.updatedAt,
      transactions: transactions ?? this.transactions,
      nextCursor: nextCursor == _sentinel
          ? this.nextCursor
          : nextCursor as String?,
      hasMore: hasMore ?? this.hasMore,
      isLoading: isLoading ?? this.isLoading,
      isLoadingMore: isLoadingMore ?? this.isLoadingMore,
      error: error == _sentinel ? this.error : error as String?,
    );
  }

  @override
  List<Object?> get props => <Object?>[
    balanceMinor,
    balance,
    updatedAt,
    transactions,
    nextCursor,
    hasMore,
    isLoading,
    isLoadingMore,
    error,
  ];
}

class StudentWalletNotifier extends Notifier<StudentWalletState> {
  StreamSubscription<RealtimeEnvelope>? _wsSub;
  int _epoch = 0;

  @override
  StudentWalletState build() {
    final user = ref.watch(
      authProvider.select((AuthState s) => s.user),
    );
    final realtime = ref.watch(realtimeClientProvider);

    unawaited(_wsSub?.cancel());
    _wsSub = realtime.events.listen((RealtimeEnvelope envelope) {
      if (!ref.mounted) {
        return;
      }
      if (envelope.event == 'wallet.balance_changed') {
        final currentUserId = ref.read(authProvider).user?.id;
        final targetId = asString(envelope.data['userId']);
        if (currentUserId != null && targetId == currentUserId) {
          unawaited(loadInitial());
        }
      }
    });

    ref.onDispose(() {
      unawaited(_wsSub?.cancel());
      _wsSub = null;
    });

    if (user == null) {
      return const StudentWalletState();
    }

    return StudentWalletState(
      balanceMinor: user.balanceMinor,
      balance: user.balance,
    );
  }

  Future<void> loadInitial() async {
    if (!ref.mounted) {
      return;
    }
    final user = ref.read(authProvider).user;
    if (user == null) {
      state = const StudentWalletState();
      return;
    }

    final epoch = ++_epoch;
    state = state.copyWith(isLoading: true, error: null);
    final api = ref.read(apiClientProvider);

    try {
      final results = await Future.wait<Object>(<Future<Object>>[
        api.getMyWallet(),
        api.getMyWalletTransactions(limit: 20),
      ]);
      if (!ref.mounted || epoch != _epoch) {
        return;
      }

      final wallet = results[0] as WalletBalance;
      final txPage = results[1] as PaginatedList<WalletTransactionItem>;

      ref.read(authProvider.notifier).applyWalletBalanceMinor(wallet.balanceMinor);
      if (!ref.mounted) {
        return;
      }
      state = state.copyWith(
        balanceMinor: wallet.balanceMinor,
        balance: wallet.balance,
        updatedAt: wallet.updatedAt,
        transactions: txPage.data,
        nextCursor: txPage.meta.nextCursor,
        hasMore: txPage.meta.hasMore,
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
    if (!state.hasMore || cursor == null || cursor.isEmpty || state.isLoadingMore) {
      return;
    }
    final epoch = _epoch;
    state = state.copyWith(isLoadingMore: true, error: null);
    try {
      final page = await ref
          .read(apiClientProvider)
          .getMyWalletTransactions(limit: 20, cursor: cursor);
      if (!ref.mounted || epoch != _epoch) {
        return;
      }
      final existingIds = state.transactions
          .map((WalletTransactionItem t) => t.id)
          .toSet();
      final combined = <WalletTransactionItem>[
        ...state.transactions,
        ...page.data.where(
          (WalletTransactionItem item) => !existingIds.contains(item.id),
        ),
      ];
      state = state.copyWith(
        transactions: combined,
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

final studentWalletProvider =
    NotifierProvider<StudentWalletNotifier, StudentWalletState>(
      StudentWalletNotifier.new,
    );

const Object _sentinel = Object();
