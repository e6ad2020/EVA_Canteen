import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/models/domain_models.dart';
import '../../core/network/api_error.dart';
import '../../core/state/app_preferences_provider.dart';
import '../../core/state/i18n_provider.dart';
import '../../design_system/eva_theme.dart';
import '../../design_system/widgets/eva_widgets.dart';
import '../catalog/state/catalog_provider.dart';
import 'state/auth_provider.dart';

class WelcomeAuthScreen extends ConsumerStatefulWidget {
  const WelcomeAuthScreen({super.key});

  @override
  ConsumerState<WelcomeAuthScreen> createState() => _WelcomeAuthScreenState();
}

class _WelcomeAuthScreenState extends ConsumerState<WelcomeAuthScreen> {
  bool _isRegister = false;
  bool _obscurePassword = true;
  String _selectedPic = 'pic2';
  String? _errorText;

  final TextEditingController _emailCtrl = TextEditingController();
  final TextEditingController _passwordCtrl = TextEditingController();
  final TextEditingController _confirmCtrl = TextEditingController();

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    _confirmCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    setState(() => _errorText = null);

    final i18n = ref.read(i18nProvider);
    final email = _emailCtrl.text.trim();
    final password = _passwordCtrl.text;

    if (!email.contains('@') || password.isEmpty) {
      setState(() => _errorText = i18n.t('valid_email_password_error'));
      return;
    }

    if (_isRegister) {
      if (password.length < 8) {
        setState(() => _errorText = i18n.t('password_min_8_error'));
        return;
      }
      if (password != _confirmCtrl.text) {
        setState(() => _errorText = i18n.t('passwords_mismatch_error'));
        return;
      }
    }

    final authNotifier = ref.read(authProvider.notifier);
    try {
      final UserProfile user;
      if (_isRegister) {
        user = await authNotifier.register(
          email: email,
          password: password,
          profilePic: _selectedPic,
        );
      } else {
        user = await authNotifier.login(
          email: email,
          password: password,
        );
      }
      if (!mounted) {
        return;
      }
      await HapticFeedback.mediumImpact();
      if (!mounted) {
        return;
      }
      context.go(user.isOperator ? '/admin/kds' : '/menu');
    } on ApiException catch (err) {
      if (!mounted) {
        return;
      }
      setState(() => _errorText = localizeApiError(err, i18n));
    } catch (err) {
      if (!mounted) {
        return;
      }
      setState(() => _errorText = err.toString());
    }
  }

  void _enterGuestMenu() {
    unawaited(HapticFeedback.selectionClick());
    ref.read(authProvider.notifier).enterGuestMode();
    context.go('/menu');
  }

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);
    final i18n = ref.watch(i18nProvider);
    final isArabic = ref.watch(
      appPreferencesProvider.select(
        (AppPreferencesState p) => p.locale.languageCode == 'ar',
      ),
    );
    final isOpen = ref.watch(
      catalogProvider.select((CatalogState s) => s.settings.canteenOpen),
    );
    final busy = ref.watch(
      authProvider.select((AuthState s) => s.isSubmitting),
    );
    String t(String key, [Map<String, String>? params]) => i18n.t(key, params);

    return Scaffold(
      backgroundColor: Colors.transparent,
      body: EvaScaffoldBackground(
        child: SafeArea(
          child: LayoutBuilder(
            builder: (BuildContext context, BoxConstraints constraints) {
              final isWide = constraints.maxWidth >= 860;
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 10, 16, 2),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      crossAxisAlignment: CrossAxisAlignment.center,
                      children: <Widget>[
                        OutlinedButton.icon(
                          key: const ValueKey<String>(
                            'welcome_language_toggle',
                          ),
                          onPressed: () {
                            unawaited(HapticFeedback.lightImpact());
                            ref
                                .read(appPreferencesProvider.notifier)
                                .toggleLanguage();
                          },
                          style: OutlinedButton.styleFrom(
                            foregroundColor: tokens.textPrimary,
                            backgroundColor: tokens.surfaceElevated.withValues(
                              alpha: tokens.isNight ? 0.72 : 0.88,
                            ),
                            side: BorderSide(
                              color: tokens.borderSubtle,
                              width: math.max(tokens.borderWidth, 1.0),
                            ),
                            shape: const StadiumBorder(),
                            minimumSize: const Size(0, 32),
                            padding: const EdgeInsets.symmetric(
                              horizontal: 12,
                              vertical: 6,
                            ),
                            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                            textStyle: Theme.of(context).textTheme.labelMedium
                                ?.copyWith(fontWeight: FontWeight.w700),
                          ),
                          icon: const Icon(Icons.translate_rounded, size: 14),
                          label: Text(isArabic ? 'English' : 'عربي'),
                        ),
                        const SizedBox(width: 12),
                        Flexible(
                          child: EvaStatusBadge(
                            key: const ValueKey<String>(
                              'welcome_canteen_status_badge',
                            ),
                            label: isOpen
                                ? t('canteen_open_badge')
                                : t('canteen_closed_badge'),
                            background: isOpen
                                ? tokens.statusDeliveredBg
                                : tokens.statusClosedBg,
                            foreground: isOpen
                                ? tokens.statusDeliveredFg
                                : tokens.statusClosedFg,
                            icon: isOpen
                                ? Icons.storefront_rounded
                                : Icons.storefront_outlined,
                            pulsing: isOpen,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Expanded(
                    child: Center(
                      child: SingleChildScrollView(
                        padding: isWide
                            ? const EdgeInsets.symmetric(
                                horizontal: 36,
                                vertical: 24,
                              )
                            : const EdgeInsets.fromLTRB(20, 0, 20, 16),
                        child: ConstrainedBox(
                          constraints: BoxConstraints(
                            maxWidth: isWide ? 1040 : 460,
                          ),
                          child: isWide
                              ? Row(
                                  crossAxisAlignment: CrossAxisAlignment.center,
                                  children: <Widget>[
                                    Expanded(
                                      flex: 5,
                                      child: EvaReveal(
                                        index: 0,
                                        child: _buildWideHero(
                                          context,
                                          tokens,
                                          t,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 40),
                                    Expanded(
                                      flex: 5,
                                      child: _buildAuthColumn(
                                        context,
                                        tokens,
                                        t,
                                        busy,
                                        isWide: true,
                                      ),
                                    ),
                                  ],
                                )
                              : _buildAuthColumn(
                                  context,
                                  tokens,
                                  t,
                                  busy,
                                  isWide: false,
                                ),
                        ),
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Widget _buildWideHero(
    BuildContext context,
    EvaTokens tokens,
    String Function(String, [Map<String, String>?]) t,
  ) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        const _SimpleBrandHeader(isWide: true),
        const SizedBox(height: 18),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          decoration: BoxDecoration(
            color: tokens.brandSoftBg,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: tokens.borderSubtle),
          ),
          child: Text(
            t('welcome_eyebrow'),
            style: Theme.of(context).textTheme.labelMedium?.copyWith(
              color: tokens.brandPrimary,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
        const SizedBox(height: 14),
        Text(
          t('welcome_headline'),
          style: Theme.of(context).textTheme.headlineLarge,
        ),
        const SizedBox(height: 10),
        Text(
          t('welcome_subtitle'),
          style: Theme.of(context).textTheme.bodyMedium?.copyWith(
            color: tokens.textSecondary,
          ),
        ),
        const SizedBox(height: 20),
        Wrap(
          spacing: 10,
          runSpacing: 10,
          children: <Widget>[
            _HeroPill(
              icon: Icons.bolt_rounded,
              label: t('welcome_feat_fast'),
              tokens: tokens,
            ),
            _HeroPill(
              icon: Icons.account_balance_wallet_outlined,
              label: t('welcome_feat_pay'),
              tokens: tokens,
            ),
            _HeroPill(
              icon: Icons.local_offer_outlined,
              label: t('welcome_feat_deals'),
              tokens: tokens,
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildHeader(
    BuildContext context,
    EvaTokens tokens,
    String Function(String, [Map<String, String>?]) t,
  ) {
    return Column(
      key: ValueKey<String>('auth_header_$_isRegister'),
      crossAxisAlignment: CrossAxisAlignment.center,
      children: <Widget>[
        Text(
          _isRegister ? t('auth_create_title') : t('auth_welcome_back'),
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.headlineSmall,
        ),
        const SizedBox(height: 4),
        Text(
          _isRegister ? t('auth_register_sub') : t('auth_signin_sub'),
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.bodySmall,
        ),
      ],
    );
  }

  Widget _buildAuthColumn(
    BuildContext context,
    EvaTokens tokens,
    String Function(String, [Map<String, String>?]) t,
    bool busy, {
    required bool isWide,
  }) {
    final disableMotion = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    final headerSwitchDuration = disableMotion
        ? Duration.zero
        : const Duration(milliseconds: 220);
    final sectionAnimDuration = disableMotion
        ? Duration.zero
        : const Duration(milliseconds: 240);

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: <Widget>[
        if (!isWide) ...<Widget>[
          const _SimpleBrandHeader(isWide: false),
          const SizedBox(height: 8),
        ],
        EvaReveal(
          index: 1,
          child: EvaSurfaceCard(
            padding: EdgeInsets.all(isWide ? 26 : 22),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                AnimatedSwitcher(
                  duration: headerSwitchDuration,
                  switchInCurve: Curves.easeOutCubic,
                  switchOutCurve: Curves.easeInCubic,
                  transitionBuilder: (Widget child, Animation<double> anim) {
                    return FadeTransition(
                      opacity: anim,
                      child: SlideTransition(
                        position: Tween<Offset>(
                          begin: Offset(_isRegister ? 0.04 : -0.04, 0),
                          end: Offset.zero,
                        ).animate(anim),
                        child: child,
                      ),
                    );
                  },
                  child: _buildHeader(context, tokens, t),
                ),
                const SizedBox(height: 16),
                _AuthModeSegmentedBar(
                  signInLabel: t('sign_in_tab'),
                  registerLabel: t('register_tab'),
                  isRegister: _isRegister,
                  onSelect: (bool register) {
                    if (_isRegister == register) {
                      return;
                    }
                    unawaited(HapticFeedback.selectionClick());
                    setState(() {
                      _isRegister = register;
                      _errorText = null;
                    });
                  },
                ),
                AnimatedSize(
                  duration: sectionAnimDuration,
                  curve: Curves.easeOutCubic,
                  alignment: Alignment.topCenter,
                  child: _isRegister
                      ? Column(
                          key: const ValueKey<String>('register_avatar_picker'),
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: <Widget>[
                            const SizedBox(height: 16),
                            Text(
                              t('choose_avatar_label'),
                              style: Theme.of(context).textTheme.labelMedium,
                            ),
                            const SizedBox(height: 8),
                            Row(
                              children: <Widget>[
                                for (var i = 0; i < UserProfile.avatarPics.length; i++)
                                  Expanded(
                                    child: Padding(
                                      padding: EdgeInsetsDirectional.only(
                                        end: i < UserProfile.avatarPics.length - 1
                                            ? 10
                                            : 0,
                                      ),
                                      child: _AvatarChoiceTile(
                                        picKey: UserProfile.avatarPics[i],
                                        selected:
                                            _selectedPic ==
                                            UserProfile.avatarPics[i],
                                        tokens: tokens,
                                        onTap: () {
                                          unawaited(
                                            HapticFeedback.selectionClick(),
                                          );
                                          setState(
                                            () => _selectedPic =
                                                UserProfile.avatarPics[i],
                                          );
                                        },
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                          ],
                        )
                      : const SizedBox.shrink(),
                ),
                const SizedBox(height: 16),
                Text(
                  t('email_label'),
                  style: Theme.of(context).textTheme.labelMedium,
                ),
                const SizedBox(height: 6),
                TextField(
                  controller: _emailCtrl,
                  keyboardType: TextInputType.emailAddress,
                  autofillHints: const <String>[AutofillHints.email],
                  textInputAction: TextInputAction.next,
                  decoration: InputDecoration(
                    hintText: t('email_hint'),
                    prefixIcon: const Icon(
                      Icons.alternate_email_rounded,
                      size: 19,
                    ),
                  ),
                ),
                const SizedBox(height: 14),
                Text(
                  t('password_label'),
                  style: Theme.of(context).textTheme.labelMedium,
                ),
                const SizedBox(height: 6),
                TextField(
                  controller: _passwordCtrl,
                  obscureText: _obscurePassword,
                  autofillHints: <String>[
                    _isRegister
                        ? AutofillHints.newPassword
                        : AutofillHints.password,
                  ],
                  textInputAction: _isRegister
                      ? TextInputAction.next
                      : TextInputAction.done,
                  onSubmitted: (_) {
                    if (!_isRegister) {
                      unawaited(_submit());
                    }
                  },
                  decoration: InputDecoration(
                    hintText: '••••••••',
                    prefixIcon: const Icon(
                      Icons.lock_outline_rounded,
                      size: 19,
                    ),
                    suffixIcon: IconButton(
                      onPressed: () => setState(
                        () => _obscurePassword = !_obscurePassword,
                      ),
                      icon: Icon(
                        _obscurePassword
                            ? Icons.visibility_outlined
                            : Icons.visibility_off_outlined,
                        size: 19,
                      ),
                    ),
                  ),
                ),
                AnimatedSize(
                  duration: sectionAnimDuration,
                  curve: Curves.easeOutCubic,
                  alignment: Alignment.topCenter,
                  child: _isRegister
                      ? Column(
                          key: const ValueKey<String>(
                            'register_confirm_section',
                          ),
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: <Widget>[
                            const SizedBox(height: 14),
                            Text(
                              t('confirm_password_label'),
                              style: Theme.of(context).textTheme.labelMedium,
                            ),
                            const SizedBox(height: 6),
                            TextField(
                              controller: _confirmCtrl,
                              obscureText: _obscurePassword,
                              textInputAction: TextInputAction.done,
                              onSubmitted: (_) => unawaited(_submit()),
                              decoration: const InputDecoration(
                                hintText: '••••••••',
                                prefixIcon: Icon(
                                  Icons.verified_user_outlined,
                                  size: 19,
                                ),
                              ),
                            ),
                          ],
                        )
                      : const SizedBox.shrink(),
                ),
                if (_errorText != null) ...<Widget>[
                  const SizedBox(height: 14),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: tokens.statusClosedBg,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: tokens.statusClosedFg.withValues(alpha: 0.3),
                      ),
                    ),
                    child: Row(
                      children: <Widget>[
                        Icon(
                          Icons.error_outline_rounded,
                          size: 18,
                          color: tokens.statusClosedFg,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            _errorText!,
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(
                                  color: tokens.statusClosedFg,
                                  fontWeight: FontWeight.w600,
                                ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
                const SizedBox(height: 20),
                EvaPressable(
                  child: SizedBox(
                    height: 50,
                    child: FilledButton(
                      onPressed: busy ? null : () => unawaited(_submit()),
                      child: busy
                          ? SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(
                                strokeWidth: 2.2,
                                color: tokens.brandOnPrimary,
                              ),
                            )
                          : AnimatedSwitcher(
                              duration: headerSwitchDuration,
                              switchInCurve: Curves.easeOutCubic,
                              switchOutCurve: Curves.easeInCubic,
                              child: Row(
                                key: ValueKey<String>('cta_$_isRegister'),
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: <Widget>[
                                  Flexible(
                                    child: Text(
                                      _isRegister
                                          ? t('register_cta')
                                          : t('login_cta'),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  const Icon(
                                    Icons.arrow_forward_rounded,
                                    size: 18,
                                  ),
                                ],
                              ),
                            ),
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                EvaPressable(
                  child: SizedBox(
                    height: 46,
                    child: OutlinedButton.icon(
                      onPressed: busy ? null : _enterGuestMenu,
                      icon: const Icon(
                        Icons.restaurant_menu_rounded,
                        size: 18,
                      ),
                      label: Text(
                        t('browse_menu_guest'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _HeroPill extends StatelessWidget {
  const _HeroPill({
    required this.icon,
    required this.label,
    required this.tokens,
  });

  final IconData icon;
  final String label;
  final EvaTokens tokens;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: tokens.surfaceElevated.withValues(
          alpha: tokens.isNight ? 0.75 : 0.9,
        ),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: tokens.borderSubtle),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          Icon(icon, size: 16, color: tokens.brandPrimary),
          const SizedBox(width: 7),
          Text(
            label,
            style: Theme.of(context).textTheme.labelMedium?.copyWith(
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _SimpleBrandHeader extends StatelessWidget {
  const _SimpleBrandHeader({required this.isWide});

  final bool isWide;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: EvaBrandLogo(size: isWide ? 236 : 176, hero: true),
    );
  }
}

class _AuthModeSegmentedBar extends StatelessWidget {
  const _AuthModeSegmentedBar({
    required this.signInLabel,
    required this.registerLabel,
    required this.isRegister,
    required this.onSelect,
  });

  final String signInLabel;
  final String registerLabel;
  final bool isRegister;
  final ValueChanged<bool> onSelect;

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);
    final disableMotion = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    final duration = disableMotion
        ? Duration.zero
        : const Duration(milliseconds: 240);

    return Container(
      height: 46,
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: tokens.surfaceSubtle,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
          color: tokens.borderSubtle.withValues(alpha: 0.7),
        ),
      ),
      child: Stack(
        children: <Widget>[
          AnimatedAlign(
            duration: duration,
            curve: Curves.easeOutCubic,
            alignment: isRegister
                ? AlignmentDirectional.centerEnd
                : AlignmentDirectional.centerStart,
            child: FractionallySizedBox(
              widthFactor: 0.5,
              heightFactor: 1.0,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: tokens.surfaceElevated,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: tokens.borderSubtle),
                  boxShadow: tokens.isNight
                      ? null
                      : <BoxShadow>[
                          BoxShadow(
                            color: tokens.brandPrimary.withValues(alpha: 0.08),
                            blurRadius: 8,
                            offset: const Offset(0, 2),
                          ),
                        ],
                ),
              ),
            ),
          ),
          Row(
            children: <Widget>[
              Expanded(
                child: _ModeTabButton(
                  label: signInLabel,
                  selected: !isRegister,
                  onTap: () => onSelect(false),
                ),
              ),
              Expanded(
                child: _ModeTabButton(
                  label: registerLabel,
                  selected: isRegister,
                  onTap: () => onSelect(true),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _AvatarChoiceTile extends StatelessWidget {
  const _AvatarChoiceTile({
    required this.picKey,
    required this.selected,
    required this.tokens,
    required this.onTap,
  });

  final String picKey;
  final bool selected;
  final EvaTokens tokens;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        curve: Curves.easeOutCubic,
        padding: const EdgeInsets.symmetric(vertical: 10),
        decoration: BoxDecoration(
          color: selected ? tokens.brandSoftBg : tokens.surfaceSubtle,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: selected ? tokens.brandPrimary : tokens.borderSubtle,
            width: selected ? 1.8 : 1,
          ),
        ),
        child: Center(
          child: Stack(
            clipBehavior: Clip.none,
            children: <Widget>[
              EvaAvatar(profilePic: picKey, radius: 22, isSelected: selected),
              if (selected)
                PositionedDirectional(
                  end: -2,
                  bottom: -2,
                  child: Container(
                    width: 18,
                    height: 18,
                    decoration: BoxDecoration(
                      color: tokens.brandPrimary,
                      shape: BoxShape.circle,
                      border: Border.all(
                        color: tokens.surfaceElevated,
                        width: 1.5,
                      ),
                    ),
                    child: Icon(
                      Icons.check_rounded,
                      size: 11,
                      color: tokens.brandOnPrimary,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ModeTabButton extends StatelessWidget {
  const _ModeTabButton({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);
    final baseStyle = Theme.of(context).textTheme.labelLarge ?? const TextStyle();
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: AnimatedDefaultTextStyle(
            duration: const Duration(milliseconds: 180),
            curve: Curves.easeOutCubic,
            style: baseStyle.copyWith(
              color: selected ? tokens.textPrimary : tokens.textSecondary,
              fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
            ),
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ),
      ),
    );
  }
}
