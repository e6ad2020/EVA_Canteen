import 'dart:async';

import 'package:equatable/equatable.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/localization/eva_i18n.dart';
import '../../../core/models/domain_models.dart';
import '../../../core/network/api_error.dart';
import '../../../core/state/app_preferences_provider.dart';
import '../../../core/state/network_providers.dart';
import '../../auth/state/auth_provider.dart';
import '../../catalog/state/catalog_provider.dart';

class AdminAnalyticsState extends Equatable {
  const AdminAnalyticsState({
    required this.data,
    required this.selectedYear,
    required this.selectedMonth,
    this.isLoading = false,
    this.error,
  });

  static AdminAnalyticsState initialNow() {
    final now = DateTime.now();
    return AdminAnalyticsState(
      data: AnalyticsData.empty,
      selectedYear: now.year,
      selectedMonth: now.month,
    );
  }

  final AnalyticsData data;
  final int selectedYear;
  final int selectedMonth;
  final bool isLoading;
  final String? error;

  AdminAnalyticsState copyWith({
    AnalyticsData? data,
    int? selectedYear,
    int? selectedMonth,
    bool? isLoading,
    Object? error = _sentinel,
  }) {
    return AdminAnalyticsState(
      data: data ?? this.data,
      selectedYear: selectedYear ?? this.selectedYear,
      selectedMonth: selectedMonth ?? this.selectedMonth,
      isLoading: isLoading ?? this.isLoading,
      error: error == _sentinel ? this.error : error as String?,
    );
  }

  @override
  List<Object?> get props => <Object?>[
    data,
    selectedYear,
    selectedMonth,
    isLoading,
    error,
  ];
}

class AdminAnalyticsNotifier extends Notifier<AdminAnalyticsState> {
  int _epoch = 0;

  @override
  AdminAnalyticsState build() {
    final isAdmin = ref.watch(
      authProvider.select((AuthState s) => s.isAdmin),
    );
    final initial = AdminAnalyticsState.initialNow();
    if (!isAdmin) {
      return initial;
    }
    unawaited(Future<void>.microtask(() => load()));
    return initial.copyWith(isLoading: true);
  }

  Future<void> load({int? year, int? month}) async {
    if (!ref.mounted) {
      return;
    }
    if (!ref.read(authProvider).isAdmin) {
      state = AdminAnalyticsState.initialNow();
      return;
    }

    final targetYear = year ?? state.selectedYear;
    final targetMonth = month ?? state.selectedMonth;
    final epoch = ++_epoch;

    state = state.copyWith(
      selectedYear: targetYear,
      selectedMonth: targetMonth,
      isLoading: true,
      error: null,
    );

    try {
      final result = await ref
          .read(apiClientProvider)
          .getAnalytics(year: targetYear, month: targetMonth);
      if (!ref.mounted || epoch != _epoch) {
        return;
      }
      state = state.copyWith(
        data: result,
        selectedYear: result.selectedYear,
        selectedMonth: result.selectedMonth,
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

  Future<void> selectYear(int year) =>
      load(year: year, month: state.selectedMonth);

  Future<void> selectMonth(int month) =>
      load(year: state.selectedYear, month: month);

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

final adminAnalyticsProvider =
    NotifierProvider<AdminAnalyticsNotifier, AdminAnalyticsState>(
      AdminAnalyticsNotifier.new,
    );

const Object _sentinel = Object();
