import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/localization/eva_i18n.dart';
import '../../core/models/domain_models.dart';
import '../../core/network/api_error.dart';
import '../../core/notifications/notification_providers.dart';
import '../../core/notifications/notification_service.dart';
import '../../core/state/app_preferences_provider.dart';
import '../../core/state/i18n_provider.dart';
import '../../core/state/network_providers.dart';
import '../../core/state/ui_notice_provider.dart';
import '../../design_system/eva_theme.dart';
import '../../design_system/widgets/eva_widgets.dart';
import '../auth/state/auth_provider.dart';
import '../student/student_wallet_history_sheet.dart';

class SharedSettingsView extends ConsumerStatefulWidget {
  const SharedSettingsView({super.key});

  @override
  ConsumerState<SharedSettingsView> createState() => _SharedSettingsViewState();
}

class _SharedSettingsViewState extends ConsumerState<SharedSettingsView> {
  static const double _kProjectTeamImageWidth = 280.0;
  static const double _kProjectTeamImageBorder = 1.8;

  Future<void> _handleSignOut({bool allDevices = false}) async {
    await ref.read(authProvider.notifier).logout(allDevices: allDevices);
    if (mounted) {
      context.go('/welcome');
    }
  }

  @override
  Widget build(BuildContext context) {
    final prefs = ref.watch(appPreferencesProvider);
    final prefsNotifier = ref.read(appPreferencesProvider.notifier);
    final authState = ref.watch(authProvider);
    final user = authState.user;
    final serverConfig = ref.watch(serverConfigProvider);
    final i18n = ref.watch(i18nProvider);
    final tokens = EvaTokens.of(context);

    return EvaFloatingHeaderScaffold(
      initialHeaderHeight: 66.0,
      headerBuilder: (context, isScrolled) => EvaGlassBar(
        isScrolled: isScrolled,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Row(
          children: [
            Expanded(
              child: Text(
                i18n.t('nav_settings'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.headlineSmall,
              ),
            ),
          ],
        ),
      ),
      bodyBuilder: (context, topClearance, _) => ListView(
        padding: EdgeInsets.fromLTRB(
          16,
          topClearance + 8,
          16,
          32 + EvaFloatingNavBar.bottomClearance(context),
        ),
        children: [
          Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 720),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (user != null || authState.isGuest) ...[
                    EvaReveal(
                      index: 0,
                      child: EvaSurfaceCard(
                        padding: const EdgeInsets.all(18),
                        child: LayoutBuilder(
                          builder: (context, constraints) {
                            final compact = constraints.maxWidth < 420;
                            final isGuest = user == null;
                            final signOutBtn = OutlinedButton.icon(
                              onPressed: () => unawaited(_handleSignOut()),
                              icon: const Icon(Icons.logout_rounded, size: 17),
                              label: Text(
                                isGuest
                                    ? i18n.t('sign_in_tab')
                                    : i18n.t('sign_out_cta'),
                              ),
                            );

                            final userMeta = Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    isGuest
                                        ? i18n.t('guest_mode_short')
                                        : user.email,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: Theme.of(
                                      context,
                                    ).textTheme.titleMedium,
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    isGuest
                                        ? i18n.t('browse_menu_guest')
                                        : switch (user.role) {
                                            UserRole.admin => i18n.t(
                                              'admin_portal_title',
                                            ),
                                            UserRole.staff => i18n.t(
                                              'role_staff_badge',
                                            ),
                                            UserRole.student =>
                                              '${i18n.t('wallet_balance_label')}: ${i18n.formatPrice(user.balance)}',
                                          },
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: Theme.of(
                                      context,
                                    ).textTheme.bodySmall,
                                  ),
                                ],
                              ),
                            );

                            final avatar = EvaAvatar(
                              profilePic: user?.profilePic ?? 'pfp1.png',
                              radius: 24,
                            );

                            final signedInActions = user == null
                                ? const <Widget>[]
                                : <Widget>[
                                    if (user.isStudent)
                                      OutlinedButton.icon(
                                        key: const ValueKey(
                                          'settings_wallet_history_button',
                                        ),
                                        onPressed: () => unawaited(
                                          StudentWalletHistorySheet.show(
                                            context,
                                          ),
                                        ),
                                        icon: const Icon(
                                          Icons.receipt_long_rounded,
                                          size: 17,
                                        ),
                                        label: Text(i18n.t('wallet_history_cta')),
                                      ),
                                    OutlinedButton.icon(
                                      key: const ValueKey(
                                        'settings_profile_security_button',
                                      ),
                                      onPressed: () => unawaited(
                                        _showAccountSecurityDialog(
                                          context,
                                          user,
                                          i18n,
                                          tokens,
                                        ),
                                      ),
                                      icon: const Icon(
                                        Icons.manage_accounts_outlined,
                                        size: 17,
                                      ),
                                      label: Text(
                                        i18n.isRtl
                                            ? 'الحساب والأمان'
                                            : 'Profile & Security',
                                      ),
                                    ),
                                  ];

                            if (compact) {
                              return Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Row(
                                    children: [
                                      avatar,
                                      const SizedBox(width: 12),
                                      userMeta,
                                    ],
                                  ),
                                  const SizedBox(height: 12),
                                  if (signedInActions.isNotEmpty) ...[
                                    Wrap(
                                      spacing: 8,
                                      runSpacing: 8,
                                      children: signedInActions,
                                    ),
                                    const SizedBox(height: 10),
                                  ],
                                  signOutBtn,
                                ],
                              );
                            }

                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Row(
                                  children: [
                                    avatar,
                                    const SizedBox(width: 14),
                                    userMeta,
                                    const SizedBox(width: 10),
                                    signOutBtn,
                                  ],
                                ),
                                if (signedInActions.isNotEmpty) ...[
                                  const SizedBox(height: 12),
                                  Wrap(
                                    spacing: 10,
                                    runSpacing: 8,
                                    children: signedInActions,
                                  ),
                                ],
                              ],
                            );
                          },
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                  ],

                      EvaReveal(
                        index: 1,
                        child: EvaSurfaceCard(
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                i18n.t('appearance_title'),
                                style: Theme.of(context).textTheme.titleLarge,
                              ),
                              const SizedBox(height: 14),
                              Row(
                                children: [
                                  Expanded(
                                    child: _SurfaceModeTile(
                                      icon: Icons.wb_sunny_outlined,
                                      label: i18n.t('mode_daylight'),
                                      selected:
                                          prefs.surfaceMode ==
                                          EvaSurfaceMode.daylight,
                                      onTap: () => prefsNotifier.setSurfaceMode(
                                        EvaSurfaceMode.daylight,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: _SurfaceModeTile(
                                      icon: Icons.dark_mode_outlined,
                                      label: i18n.t('mode_night'),
                                      selected:
                                          prefs.surfaceMode ==
                                          EvaSurfaceMode.nightShift,
                                      onTap: () => prefsNotifier.setSurfaceMode(
                                        EvaSurfaceMode.nightShift,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 18),
                              Wrap(
                                spacing: 10,
                                runSpacing: 10,
                                children: [
                                  for (final preset in EvaAccentPreset.values)
                                    _AccentSwatchChip(
                                      preset: preset,
                                      label: i18n.t(preset.i18nKey),
                                      isNight: tokens.isNight,
                                      selected: prefs.accentPreset == preset,
                                      onTap: () {
                                        HapticFeedback.selectionClick();
                                        prefsNotifier.setAccentPreset(preset);
                                      },
                                    ),
                                ],
                              ),
                              if (!tokens.isLiquidGlass && !tokens.isMoon) ...[
                                const SizedBox(height: 14),
                                SwitchListTile.adaptive(
                                  contentPadding: EdgeInsets.zero,
                                  value: prefs.showDoodlePattern,
                                  onChanged: prefsNotifier.setShowDoodlePattern,
                                  title: Text(i18n.t('doodle_pattern_toggle')),
                                ),
                              ],
                              const Divider(height: 28),
                              Text(
                                i18n.t('navbar_behavior_title'),
                                style: Theme.of(context).textTheme.titleMedium,
                              ),
                              const SizedBox(height: 4),
                              Text(
                                i18n.t('navbar_behavior_sub'),
                                style: Theme.of(context).textTheme.bodySmall,
                              ),
                              const SizedBox(height: 12),
                              Wrap(
                                spacing: 8,
                                runSpacing: 8,
                                children: [
                                  for (final behavior
                                      in EvaNavBarBehavior.values)
                                    ChoiceChip(
                                      selected:
                                          prefs.navBarBehavior == behavior,
                                      label: Text(i18n.t(behavior.i18nKey)),
                                      onSelected: (_) {
                                        HapticFeedback.selectionClick();
                                        prefsNotifier.setNavBarBehavior(
                                          behavior,
                                        );
                                      },
                                    ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: 16),

                      EvaReveal(
                        index: 2,
                        child: EvaSurfaceCard(
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                i18n.t('language_label'),
                                style: Theme.of(context).textTheme.titleMedium,
                              ),
                              const SizedBox(height: 12),
                              Row(
                                children: [
                                  Expanded(
                                    child: OutlinedButton(
                                      onPressed: () =>
                                          prefsNotifier.setLanguage('en'),
                                      style: OutlinedButton.styleFrom(
                                        backgroundColor:
                                            prefs.locale.languageCode == 'en'
                                            ? tokens.brandSoftBg
                                            : null,
                                        side: BorderSide(
                                          color:
                                              prefs.locale.languageCode == 'en'
                                              ? tokens.brandPrimary
                                              : tokens.borderSubtle,
                                          width:
                                              prefs.locale.languageCode == 'en'
                                              ? 1.8
                                              : tokens.borderWidth,
                                        ),
                                      ),
                                      child: const Text('English'),
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: OutlinedButton(
                                      onPressed: () =>
                                          prefsNotifier.setLanguage('ar'),
                                      style: OutlinedButton.styleFrom(
                                        backgroundColor:
                                            prefs.locale.languageCode == 'ar'
                                            ? tokens.brandSoftBg
                                            : null,
                                        side: BorderSide(
                                          color:
                                              prefs.locale.languageCode == 'ar'
                                              ? tokens.brandPrimary
                                              : tokens.borderSubtle,
                                          width:
                                              prefs.locale.languageCode == 'ar'
                                              ? 1.8
                                              : tokens.borderWidth,
                                        ),
                                      ),
                                      child: const Text('العربية'),
                                    ),
                                  ),
                                ],
                              ),
                              const Divider(height: 28),
                              Row(
                                children: [
                                  Icon(
                                    Icons.dns_outlined,
                                    color: tokens.brandPrimary,
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          i18n.t('server_connection_label'),
                                          style: Theme.of(
                                            context,
                                          ).textTheme.titleSmall,
                                        ),
                                        const SizedBox(height: 2),
                                        Text(
                                          serverConfig.httpBaseUrl,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: Theme.of(
                                            context,
                                          ).textTheme.bodySmall,
                                        ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(width: 10),
                                  OutlinedButton(
                                    onPressed: () => _showServerDialog(
                                      context,
                                      ref,
                                      prefs.customServerOrigin ?? '',
                                    ),
                                    child: Text(i18n.t('edit_button')),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: 16),

                      if (authState.isGuest || (user != null && user.isStudent)) ...[
                        const EvaReveal(
                          index: 3,
                          child: _OrderReadyAlertsCard(),
                        ),
                        const SizedBox(height: 16),
                      ],

                      EvaReveal(
                        index: 4,
                        child: EvaSurfaceCard(
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Row(
                                children: [
                                  const EvaBrandLogo(size: 36),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Text(
                                      i18n.t('canteen_name'),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: Theme.of(
                                        context,
                                      ).textTheme.titleMedium,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 14),
                              SizedBox(
                                height: 48,
                                child: OutlinedButton.icon(
                                  key: const ValueKey('about_project_button'),
                                  onPressed: () {
                                    HapticFeedback.lightImpact();
                                    _showAboutProjectDialog(
                                      context,
                                      i18n,
                                      tokens,
                                    );
                                  },
                                  style: OutlinedButton.styleFrom(
                                    backgroundColor: tokens.brandSoftBg,
                                    foregroundColor: tokens.textPrimary,
                                    side: BorderSide(
                                      color: tokens.borderSubtle,
                                      width: tokens.borderWidth,
                                    ),
                                    shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(12),
                                    ),
                                  ),
                                  icon: Icon(
                                    Icons.info_outline_rounded,
                                    size: 19,
                                    color: tokens.brandPrimary,
                                  ),
                                  label: Text(
                                    i18n.t('about_project_button'),
                                    style: Theme.of(context)
                                        .textTheme
                                        .labelLarge
                                        ?.copyWith(fontWeight: FontWeight.w700),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
      ),
    );
  }

  Widget _buildPopupTransition(
    BuildContext ctx,
    Animation<double> animation,
    Animation<double> _,
    Widget child,
  ) {
    final curved = animation.drive(CurveTween(curve: Curves.easeOutCubic));
    final scale = curved.drive(Tween<double>(begin: 0.94, end: 1.0));
    return SafeArea(
      child: Center(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
          child: FadeTransition(
            opacity: curved,
            child: ScaleTransition(scale: scale, child: child),
          ),
        ),
      ),
    );
  }

  void _showAboutProjectDialog(
    BuildContext context,
    EvaTranslator i18n,
    EvaTokens tokens,
  ) {
    showGeneralDialog<void>(
      context: context,
      barrierDismissible: true,
      barrierLabel: i18n.t('about_project_title'),
      barrierColor: Colors.black.withValues(alpha: 0.56),
      transitionDuration: const Duration(milliseconds: 220),
      transitionBuilder: _buildPopupTransition,
      pageBuilder: (dialogCtx, _, _) {
        final theme = Theme.of(dialogCtx);
        return RepaintBoundary(
          key: const ValueKey('about_project_dialog_boundary'),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Material(
              color: tokens.surfaceElevated,
              surfaceTintColor: Colors.transparent,
              elevation: 16,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(20),
                side: BorderSide(
                  color: tokens.borderSubtle,
                  width: tokens.borderWidth,
                ),
              ),
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(24, 22, 24, 20),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      i18n.t('about_project_title'),
                      textAlign: TextAlign.center,
                      style: theme.textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 16),
                    Center(
                      child: SizedBox(
                        width: _kProjectTeamImageWidth,
                        height: 176,
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            color: tokens.surfaceSubtle,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(
                              color: tokens.borderSubtle,
                              width: _kProjectTeamImageBorder,
                            ),
                            boxShadow: [
                              BoxShadow(
                                color: Colors.black.withValues(
                                  alpha: tokens.isNight ? 0.35 : 0.12,
                                ),
                                blurRadius: 14,
                                offset: const Offset(0, 6),
                              ),
                            ],
                          ),
                          child: Padding(
                            padding: const EdgeInsets.all(
                              _kProjectTeamImageBorder,
                            ),
                            child: ClipRRect(
                              key: const ValueKey('about_project_photo_clip'),
                              borderRadius: BorderRadius.circular(
                                14 - _kProjectTeamImageBorder,
                              ),
                              child: Image.asset(
                                'assets/images/about_project.jpg',
                                fit: BoxFit.cover,
                                width: double.infinity,
                                height: double.infinity,
                                errorBuilder: (_, _, _) => DecoratedBox(
                                  decoration: BoxDecoration(
                                    gradient: LinearGradient(
                                      begin: Alignment.topLeft,
                                      end: Alignment.bottomRight,
                                      colors: [
                                        tokens.brandSoftBg,
                                        tokens.surfaceSubtle,
                                      ],
                                    ),
                                  ),
                                  child: Padding(
                                    padding: const EdgeInsets.all(16),
                                    child: Column(
                                      mainAxisAlignment:
                                          MainAxisAlignment.center,
                                      children: [
                                        const EvaBrandLogo(size: 60),
                                        const SizedBox(height: 10),
                                        Text(
                                          i18n.t('about_project_school_badge'),
                                          textAlign: TextAlign.center,
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: theme.textTheme.labelMedium
                                              ?.copyWith(
                                                color: tokens.textSecondary,
                                                fontWeight: FontWeight.w700,
                                              ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 18),
                    Text(
                      i18n.t('about_project_description'),
                      textAlign: TextAlign.center,
                      style: theme.textTheme.bodyMedium?.copyWith(
                        color: tokens.textPrimary,
                        height: 1.55,
                      ),
                    ),
                    const SizedBox(height: 22),
                    SizedBox(
                      height: 44,
                      child: Stack(
                        alignment: Alignment.center,
                        children: [
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 52),
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(minWidth: 120),
                              child: FilledButton(
                                key: const ValueKey(
                                  'about_project_close_button',
                                ),
                                onPressed: () => Navigator.pop(dialogCtx),
                                child: Text(i18n.t('ok_button')),
                              ),
                            ),
                          ),
                          Align(
                            alignment: AlignmentDirectional.centerEnd,
                            child: Tooltip(
                              message: i18n.t('copyright_title'),
                              child: InkWell(
                                key: const ValueKey('copyright_info_button'),
                                onTap: () {
                                  HapticFeedback.selectionClick();
                                  Navigator.pop(dialogCtx);
                                  _showCopyrightDialog(context, i18n, tokens);
                                },
                                borderRadius: BorderRadius.circular(999),
                                child: Container(
                                  width: 38,
                                  height: 38,
                                  decoration: BoxDecoration(
                                    color: tokens.surfaceSubtle,
                                    shape: BoxShape.circle,
                                    border: Border.all(
                                      color: tokens.borderSubtle,
                                      width: 1.5,
                                    ),
                                  ),
                                  child: Icon(
                                    Icons.copyright_rounded,
                                    size: 19,
                                    color: tokens.textPrimary,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  void _showCopyrightDialog(
    BuildContext context,
    EvaTranslator i18n,
    EvaTokens tokens,
  ) {
    showGeneralDialog<void>(
      context: context,
      barrierDismissible: true,
      barrierLabel: i18n.t('copyright_title'),
      barrierColor: Colors.black.withValues(alpha: 0.56),
      transitionDuration: const Duration(milliseconds: 220),
      transitionBuilder: _buildPopupTransition,
      pageBuilder: (dialogCtx, _, _) {
        final theme = Theme.of(dialogCtx);
        return RepaintBoundary(
          key: const ValueKey('copyright_dialog_boundary'),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 440),
            child: Material(
              color: tokens.surfaceElevated,
              surfaceTintColor: Colors.transparent,
              elevation: 16,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(20),
                side: BorderSide(
                  color: tokens.borderSubtle,
                  width: tokens.borderWidth,
                ),
              ),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(24, 22, 24, 20),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      i18n.t('copyright_title'),
                      textAlign: TextAlign.center,
                      style: theme.textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 14),
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxHeight: 360),
                      child: SingleChildScrollView(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            _CopyrightSectionHeading(
                              title: i18n.t('copyright_info_title'),
                              tokens: tokens,
                            ),
                            Text(
                              i18n.t('copyright_info_text'),
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: tokens.textSecondary,
                                height: 1.55,
                              ),
                            ),
                            const SizedBox(height: 14),
                            _CopyrightSectionHeading(
                              title: i18n.t('license_info_title'),
                              tokens: tokens,
                            ),
                            Text(
                              i18n.t('license_info_text'),
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: tokens.textSecondary,
                                height: 1.55,
                              ),
                            ),
                            const SizedBox(height: 14),
                            _CopyrightSectionHeading(
                              title: i18n.t('gpl_license_title'),
                              tokens: tokens,
                            ),
                            Text(
                              i18n.t('gpl_license_text_1'),
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: tokens.textSecondary,
                                height: 1.55,
                              ),
                            ),
                            const SizedBox(height: 10),
                            Text(
                              i18n.t('gpl_license_text_2'),
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: tokens.textSecondary,
                                height: 1.55,
                              ),
                            ),
                            const SizedBox(height: 10),
                            SelectableText(
                              i18n.t('gpl_license_text_3'),
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: tokens.textSecondary,
                                height: 1.55,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 18),
                    Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(minWidth: 120),
                        child: FilledButton(
                          key: const ValueKey('copyright_close_button'),
                          onPressed: () => Navigator.pop(dialogCtx),
                          child: Text(i18n.t('ok_button')),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  Future<void> _showAccountSecurityDialog(
    BuildContext context,
    UserProfile user,
    EvaTranslator i18n,
    EvaTokens tokens,
  ) async {
    String selectedPic = user.profilePic;
    final currentPwdCtrl = TextEditingController();
    final newPwdCtrl = TextEditingController();
    final confirmPwdCtrl = TextEditingController();
    bool isSaving = false;
    bool obscure = true;
    String? err;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: Text(
            i18n.isRtl ? 'الحساب والأمان' : 'Profile & Security',
          ),
          content: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    i18n.isRtl ? 'اختر الصورة الرمزية' : 'Choose Avatar',
                    style: Theme.of(ctx).textTheme.titleSmall,
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 12,
                    runSpacing: 8,
                    children: [
                      for (final pic in UserProfile.avatarPics)
                        InkWell(
                          borderRadius: BorderRadius.circular(999),
                          onTap: isSaving
                              ? null
                              : () => setDialogState(() => selectedPic = pic),
                          child: Container(
                            padding: const EdgeInsets.all(3),
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              border: Border.all(
                                color: selectedPic == pic
                                    ? tokens.brandPrimary
                                    : Colors.transparent,
                                width: 2.2,
                              ),
                            ),
                            child: EvaAvatar(profilePic: pic, radius: 24),
                          ),
                        ),
                    ],
                  ),
                  const Divider(height: 24),
                  Text(
                    i18n.isRtl ? 'تغيير كلمة المرور' : 'Change Password',
                    style: Theme.of(ctx).textTheme.titleSmall,
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: currentPwdCtrl,
                    enabled: !isSaving,
                    obscureText: obscure,
                    decoration: InputDecoration(
                      labelText: i18n.isRtl
                          ? 'كلمة المرور الحالية'
                          : 'Current password',
                      suffixIcon: IconButton(
                        onPressed: () =>
                            setDialogState(() => obscure = !obscure),
                        icon: Icon(
                          obscure
                              ? Icons.visibility_outlined
                              : Icons.visibility_off_outlined,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: newPwdCtrl,
                    enabled: !isSaving,
                    obscureText: obscure,
                    decoration: InputDecoration(
                      labelText: i18n.isRtl
                          ? 'كلمة المرور الجديدة (8 أحرف على الأقل)'
                          : 'New password (min 8 chars)',
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: confirmPwdCtrl,
                    enabled: !isSaving,
                    obscureText: obscure,
                    decoration: InputDecoration(
                      labelText: i18n.t('confirm_password_label'),
                    ),
                  ),
                  if (err != null) ...[
                    const SizedBox(height: 10),
                    Text(
                      err!,
                      style: Theme.of(ctx).textTheme.bodySmall?.copyWith(
                        color: tokens.statusClosedFg,
                      ),
                    ),
                  ],
                  const SizedBox(height: 14),
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: TextButton.icon(
                      onPressed: isSaving
                          ? null
                          : () {
                              Navigator.pop(ctx);
                              unawaited(_handleSignOut(allDevices: true));
                            },
                      icon: Icon(
                        Icons.devices_other_rounded,
                        size: 18,
                        color: tokens.statusClosedFg,
                      ),
                      label: Text(
                        i18n.isRtl
                            ? 'تسجيل الخروج من جميع الأجهزة'
                            : 'Sign out all devices',
                        style: TextStyle(color: tokens.statusClosedFg),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: isSaving ? null : () => Navigator.pop(ctx),
              child: Text(i18n.t('cancel_cta')),
            ),
            FilledButton(
              onPressed: isSaving
                  ? null
                  : () async {
                      final curr = currentPwdCtrl.text;
                      final next = newPwdCtrl.text;
                      final confirm = confirmPwdCtrl.text;
                      final picChanged = selectedPic != user.profilePic;
                      final pwdRequested = next.isNotEmpty || curr.isNotEmpty;

                      if (pwdRequested) {
                        if (curr.isEmpty) {
                          setDialogState(() {
                            err = i18n.isRtl
                                ? 'أدخل كلمة المرور الحالية أولاً.'
                                : 'Enter your current password.';
                          });
                          return;
                        }
                        if (next.length < 8) {
                          setDialogState(() {
                            err = i18n.t('password_min_8_error');
                          });
                          return;
                        }
                        if (next != confirm) {
                          setDialogState(() {
                            err = i18n.t('passwords_mismatch_error');
                          });
                          return;
                        }
                      }

                      if (!picChanged && !pwdRequested) {
                        Navigator.pop(ctx);
                        return;
                      }

                      setDialogState(() {
                        isSaving = true;
                        err = null;
                      });

                      try {
                        final res = await ref
                            .read(authProvider.notifier)
                            .updateProfile(
                              profilePic: picChanged ? selectedPic : null,
                              currentPassword: pwdRequested ? curr : null,
                              newPassword: pwdRequested ? next : null,
                            );
                        if (ctx.mounted) {
                          Navigator.pop(ctx);
                        }
                        if (mounted) {
                          final msg = res.revokedSessionsCount > 0
                              ? (i18n.isRtl
                                    ? 'تم التحديث وإنهاء ${res.revokedSessionsCount} جلسات أخرى.'
                                    : 'Updated (${res.revokedSessionsCount} other session(s) signed out).')
                              : i18n.t('save_cta');
                          ref.read(uiNoticeProvider.notifier).show(msg);
                        }
                      } catch (error) {
                        if (ctx.mounted) {
                          setDialogState(() {
                            isSaving = false;
                            err = localizeApiError(error, i18n);
                          });
                        }
                      }
                    },
              child: isSaving
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : Text(i18n.t('save_cta')),
            ),
          ],
        ),
      ),
    );
  }

  void _showServerDialog(
    BuildContext context,
    WidgetRef ref,
    String initialValue,
  ) {
    final i18n = ref.read(i18nProvider);
    final tokens = EvaTokens.of(context);
    final ctrl = TextEditingController(text: initialValue);
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(i18n.t('server_connection_label')),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextField(
              controller: ctrl,
              textDirection: TextDirection.ltr,
              decoration: const InputDecoration(
                hintText: 'https://eva-canteen-backend.onrender.com',
              ),
            ),
            const SizedBox(height: 8),
            Text(
              i18n.isRtl
                  ? 'تغيير الخادم يُسجّل الخروج من الجلسة الحالية.'
                  : 'Changing the server signs out active sessions.',
              style: Theme.of(
                ctx,
              ).textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
            ),
          ],
        ),
        actions: [
          if (initialValue.trim().isNotEmpty)
            TextButton(
              onPressed: () {
                ref
                    .read(appPreferencesProvider.notifier)
                    .setCustomServerOrigin(null);
                Navigator.pop(ctx);
              },
              child: Text(i18n.isRtl ? 'إعادة ضبط' : 'Reset'),
            ),
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(i18n.t('cancel_cta')),
          ),
          FilledButton(
            onPressed: () {
              ref
                  .read(appPreferencesProvider.notifier)
                  .setCustomServerOrigin(ctrl.text);
              Navigator.pop(ctx);
            },
            child: Text(i18n.t('save_cta')),
          ),
        ],
      ),
    );
  }
}

class _CopyrightSectionHeading extends StatelessWidget {
  const _CopyrightSectionHeading({
    required this.title,
    required this.tokens,
  });

  final String title;
  final EvaTokens tokens;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 6),
      padding: const EdgeInsets.only(bottom: 4),
      decoration: BoxDecoration(
        border: Border(
          bottom: BorderSide(color: tokens.borderSubtle),
        ),
      ),
      child: Text(
        title,
        style: Theme.of(context).textTheme.titleSmall?.copyWith(
          fontWeight: FontWeight.w700,
          color: tokens.textPrimary,
        ),
      ),
    );
  }
}

class _SurfaceModeTile extends StatelessWidget {
  const _SurfaceModeTile({
    required this.icon,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        curve: Curves.easeOutCubic,
        padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 12),
        decoration: BoxDecoration(
          color: selected ? tokens.brandSoftBg : tokens.surfaceSubtle,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: selected ? tokens.brandPrimary : tokens.borderSubtle,
            width: selected ? 1.8 : tokens.borderWidth,
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              icon,
              size: 18,
              color: selected ? tokens.brandPrimary : tokens.textSecondary,
            ),
            const SizedBox(width: 8),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelLarge?.copyWith(
                  color: selected ? tokens.brandPrimary : tokens.textPrimary,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _AccentSwatchChip extends StatelessWidget {
  const _AccentSwatchChip({
    required this.preset,
    required this.label,
    required this.isNight,
    required this.selected,
    required this.onTap,
  });

  final EvaAccentPreset preset;
  final String label;
  final bool isNight;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        curve: Curves.easeOutCubic,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: selected ? tokens.brandSoftBg : tokens.surfaceElevated,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(
            color: selected ? tokens.brandPrimary : tokens.borderSubtle,
            width: selected ? 1.8 : tokens.borderWidth,
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            EvaThemeSwatch(preset: preset, isNight: isNight, size: 18),
            const SizedBox(width: 8),
            Text(
              label,
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: selected ? tokens.brandPrimary : tokens.textPrimary,
                fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _OrderReadyAlertsCard extends ConsumerWidget {
  const _OrderReadyAlertsCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final i18n = ref.watch(i18nProvider);
    final tokens = EvaTokens.of(context);
    final notifState = ref.watch(notificationControllerProvider);
    final perm = notifState.permissionState;

    final (statusLabel, badgeBg, badgeFg, icon) = switch (perm) {
      PushPermissionState.authorized => (
        i18n.t('notifications_status_enabled'),
        tokens.statusDeliveredBg,
        tokens.statusDeliveredFg,
        Icons.notifications_active_rounded,
      ),
      PushPermissionState.permanentlyDenied => (
        i18n.t('notifications_status_denied'),
        tokens.statusClosedBg,
        tokens.statusClosedFg,
        Icons.notifications_off_outlined,
      ),
      PushPermissionState.unsupported => (
        i18n.t('notifications_status_unavailable'),
        tokens.surfaceSubtle,
        tokens.textSecondary,
        Icons.bolt_rounded,
      ),
      PushPermissionState.denied || PushPermissionState.unknown => (
        i18n.t('notifications_status_disabled'),
        tokens.brandSoftBg,
        tokens.brandPrimary,
        Icons.notifications_none_rounded,
      ),
    };

    final canRequest =
        perm == PushPermissionState.denied ||
        perm == PushPermissionState.unknown;

    return EvaSurfaceCard(
      key: const ValueKey('order_ready_alerts_card'),
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: badgeBg,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(icon, color: badgeFg, size: 22),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      i18n.t('order_ready_alerts_title'),
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 2),
                    Text(
                      i18n.t('order_ready_alerts_sub'),
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Container(
                key: const ValueKey('order_ready_alerts_status_badge'),
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 6,
                ),
                decoration: BoxDecoration(
                  color: badgeBg,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  statusLabel,
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: badgeFg,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              if (canRequest)
                FilledButton.tonalIcon(
                  key: const ValueKey('enable_order_alerts_button'),
                  onPressed: notifState.syncBusy
                      ? null
                      : () {
                          HapticFeedback.selectionClick();
                          unawaited(
                            ref
                                .read(notificationControllerProvider.notifier)
                                .requestPermissionAndSync(),
                          );
                        },
                  icon: const Icon(Icons.notifications_active_outlined, size: 18),
                  label: Text(i18n.t('notifications_enable_cta')),
                ),
            ],
          ),
          if (perm == PushPermissionState.permanentlyDenied) ...[
            const SizedBox(height: 12),
            Text(
              i18n.t('notifications_denied_hint'),
              key: const ValueKey('order_ready_alerts_denied_hint'),
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
            ),
          ],
        ],
      ),
    );
  }
}

