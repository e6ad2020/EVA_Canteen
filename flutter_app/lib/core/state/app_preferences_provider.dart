import 'dart:async';

import 'package:equatable/equatable.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../design_system/eva_theme.dart';

final sharedPrefsProvider = Provider<SharedPreferences>((Ref ref) {
  throw UnimplementedError('sharedPrefsProvider must be overridden in main()');
});

class AppPreferencesState extends Equatable {
  const AppPreferencesState({
    required this.surfaceMode,
    required this.accentPreset,
    required this.showDoodlePattern,
    required this.navBarBehavior,
    required this.locale,
    this.customServerOrigin,
  });

  final EvaSurfaceMode surfaceMode;
  final EvaAccentPreset accentPreset;
  final bool showDoodlePattern;
  final EvaNavBarBehavior navBarBehavior;
  final Locale locale;
  final String? customServerOrigin;

  AppPreferencesState copyWith({
    EvaSurfaceMode? surfaceMode,
    EvaAccentPreset? accentPreset,
    bool? showDoodlePattern,
    EvaNavBarBehavior? navBarBehavior,
    Locale? locale,
    Object? customServerOrigin = _sentinel,
  }) {
    return AppPreferencesState(
      surfaceMode: surfaceMode ?? this.surfaceMode,
      accentPreset: accentPreset ?? this.accentPreset,
      showDoodlePattern: showDoodlePattern ?? this.showDoodlePattern,
      navBarBehavior: navBarBehavior ?? this.navBarBehavior,
      locale: locale ?? this.locale,
      customServerOrigin: customServerOrigin == _sentinel
          ? this.customServerOrigin
          : customServerOrigin as String?,
    );
  }

  @override
  List<Object?> get props => <Object?>[
    surfaceMode,
    accentPreset,
    showDoodlePattern,
    navBarBehavior,
    locale.languageCode,
    customServerOrigin,
  ];
}

class AppPreferencesNotifier extends Notifier<AppPreferencesState> {
  static const String _kLangKey = 'eva_pref_lang';
  static const String _kSurfaceKey = 'eva_pref_mode';
  static const String _kAccentKey = 'eva_pref_accent';
  static const String _kNavBarKey = 'eva_pref_nav_bar_behavior';
  static const String _kDoodleKey = 'eva_pref_doodle';
  static const String _kServerOriginKey = 'eva_pref_server_origin';

  @override
  AppPreferencesState build() {
    final prefs = ref.watch(sharedPrefsProvider);
    final rawSurface = prefs.getString(_kSurfaceKey);
    final rawAccent = prefs.getString(_kAccentKey);
    final showDoodle = prefs.getBool(_kDoodleKey) ?? true;
    final rawNavBar = prefs.getString(_kNavBarKey);
    final langCode = prefs.getString(_kLangKey) == 'ar' ? 'ar' : 'en';
    final rawOrigin = prefs.getString(_kServerOriginKey)?.trim();

    final surfaceMode = rawSurface == EvaSurfaceMode.nightShift.name
        ? EvaSurfaceMode.nightShift
        : EvaSurfaceMode.daylight;

    return AppPreferencesState(
      surfaceMode: surfaceMode,
      accentPreset: EvaAccentPreset.fromStorageName(rawAccent),
      showDoodlePattern: showDoodle,
      navBarBehavior: EvaNavBarBehavior.fromStorageName(rawNavBar),
      locale: Locale(langCode),
      customServerOrigin: (rawOrigin == null || rawOrigin.isEmpty)
          ? null
          : rawOrigin,
    );
  }

  void setSurfaceMode(EvaSurfaceMode mode) {
    if (state.surfaceMode == mode) {
      return;
    }
    state = state.copyWith(surfaceMode: mode);
    unawaited(
      ref.read(sharedPrefsProvider).setString(_kSurfaceKey, mode.name),
    );
  }

  void setAccentPreset(EvaAccentPreset preset) {
    if (state.accentPreset == preset) {
      return;
    }
    state = state.copyWith(accentPreset: preset);
    unawaited(
      ref.read(sharedPrefsProvider).setString(_kAccentKey, preset.name),
    );
  }

  void setShowDoodlePattern(bool value) {
    if (state.showDoodlePattern == value) {
      return;
    }
    state = state.copyWith(showDoodlePattern: value);
    unawaited(
      ref.read(sharedPrefsProvider).setBool(_kDoodleKey, value),
    );
  }

  void setNavBarBehavior(EvaNavBarBehavior behavior) {
    if (state.navBarBehavior == behavior) {
      return;
    }
    state = state.copyWith(navBarBehavior: behavior);
    unawaited(
      ref.read(sharedPrefsProvider).setString(_kNavBarKey, behavior.name),
    );
  }

  void setLanguage(String languageCode) {
    final normalized = languageCode == 'ar' ? 'ar' : 'en';
    if (state.locale.languageCode == normalized) {
      return;
    }
    state = state.copyWith(locale: Locale(normalized));
    unawaited(
      ref.read(sharedPrefsProvider).setString(_kLangKey, normalized),
    );
  }

  void toggleLanguage() {
    setLanguage(state.locale.languageCode == 'ar' ? 'en' : 'ar');
  }

  void setCustomServerOrigin(String? rawOrigin) {
    final trimmed = rawOrigin?.trim();
    final normalized = (trimmed == null || trimmed.isEmpty) ? null : trimmed;
    if (state.customServerOrigin == normalized) {
      return;
    }
    state = state.copyWith(customServerOrigin: normalized);
    final prefs = ref.read(sharedPrefsProvider);
    if (normalized == null) {
      unawaited(prefs.remove(_kServerOriginKey));
    } else {
      unawaited(prefs.setString(_kServerOriginKey, normalized));
    }
  }
}

final appPreferencesProvider =
    NotifierProvider<AppPreferencesNotifier, AppPreferencesState>(
      AppPreferencesNotifier.new,
    );

const Object _sentinel = Object();
