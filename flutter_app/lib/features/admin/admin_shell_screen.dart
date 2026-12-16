import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/network/eva_realtime_client.dart';
import '../../core/state/app_preferences_provider.dart';
import '../../core/state/i18n_provider.dart';
import '../../core/state/network_providers.dart';
import '../../core/state/ui_notice_provider.dart';
import '../../design_system/eva_theme.dart';
import '../../design_system/widgets/eva_widgets.dart';
import '../auth/state/auth_provider.dart';
import '../catalog/state/catalog_provider.dart';
import 'state/admin_kds_provider.dart';

class AdminShellScreen extends ConsumerWidget {
  const AdminShellScreen({super.key, required this.navigationShell});

  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tokens = EvaTokens.of(context);
    final i18n = ref.watch(i18nProvider);
    final navBehavior = ref.watch(
      appPreferencesProvider.select((AppPreferencesState p) => p.navBarBehavior),
    );
    final isAdmin = ref.watch(authProvider.select((AuthState s) => s.isAdmin));
    final isOpen = ref.watch(
      catalogProvider.select((CatalogState s) => s.settings.canteenOpen),
    );
    final activeKdsCount = ref.watch(
      adminKdsProvider.select((AdminKdsState s) => s.activeKdsCount),
    );

    final visibleBranchIndices = isAdmin
        ? const <int>[0, 1, 2, 3, 4]
        : const <int>[0, 4];
    final currentBranch = navigationShell.currentIndex;
    final resolvedDest = visibleBranchIndices.indexOf(currentBranch);
    final selectedDestIndex = resolvedDest >= 0 ? resolvedDest : 0;

    void onSelectDest(int destIndex) {
      final branch = visibleBranchIndices[destIndex];
      navigationShell.goBranch(branch);
    }

    // Chime & haptic alert whenever a new live order arrives in the kitchen!
    ref.listen<int>(
      adminKdsProvider.select((AdminKdsState s) => s.incomingOrderCounter),
      (int? prev, int next) {
        if (prev != null && next > prev) {
          unawaited(HapticFeedback.heavyImpact());
          unawaited(SystemSound.play(SystemSoundType.alert));
          final kds = ref.read(adminKdsProvider);
          final latest =
              kds.pendingOrders.firstOrNull ?? kds.orders.firstOrNull;
          if (latest != null && context.mounted) {
            final emailLabel = (latest.userEmail?.trim().isNotEmpty ?? false)
                ? latest.userEmail!
                : i18n.t('guest_mode_short');
            final messenger = ScaffoldMessenger.of(context);
            messenger.hideCurrentSnackBar();
            messenger.showSnackBar(
              SnackBar(
                behavior: SnackBarBehavior.floating,
                dismissDirection: DismissDirection.horizontal,
                margin: EvaFloatingNavBar.snackBarInsetPadding(context),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(16),
                ),
                backgroundColor: tokens.brandPrimary,
                content: Row(
                  children: <Widget>[
                    Icon(
                      Icons.notifications_active_rounded,
                      color: tokens.brandOnPrimary,
                      size: 18,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        i18n.isRtl
                            ? 'طلب جديد ${latest.orderNumber} من $emailLabel'
                            : 'New order ${latest.orderNumber} from $emailLabel',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: tokens.brandOnPrimary,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            );
          }
        }
      },
    );

    ref.listen<UiNotice?>(uiNoticeProvider, (UiNotice? prev, UiNotice? next) {
      if (next != null && next.id != prev?.id) {
        final messenger = ScaffoldMessenger.of(context);
        messenger.hideCurrentSnackBar();
        messenger.showSnackBar(
          SnackBar(
            behavior: SnackBarBehavior.floating,
            dismissDirection: DismissDirection.horizontal,
            margin: EvaFloatingNavBar.snackBarInsetPadding(context),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(16),
            ),
            backgroundColor: next.isError
                ? tokens.statusClosedFg
                : (next.isCelebration ? const Color(0xFF059669) : null),
            content: Text(next.message),
          ),
        );
        ref.read(uiNoticeProvider.notifier).clear();
      }
    });

    final animatedBody = EvaShellTransition(
      currentIndex: navigationShell.currentIndex,
      child: navigationShell,
    );

    final isConnected = ref.watch(
      connectionPhaseProvider.select(
        (SocketConnectionPhase phase) =>
            phase == SocketConnectionPhase.connected,
      ),
    );

    final shellTheme = Theme.of(context);
    final navSafeTheme = shellTheme.copyWith(
      snackBarTheme: shellTheme.snackBarTheme.copyWith(
        behavior: SnackBarBehavior.floating,
        insetPadding: EvaFloatingNavBar.snackBarInsetPadding(context),
      ),
    );

    return Scaffold(
      backgroundColor: Colors.transparent,
      body: LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final isWide = constraints.maxWidth >= 900;
          return EvaScaffoldBackground(
            child: Theme(
              data: navSafeTheme,
              child: Column(
                children: <Widget>[
                  const ConnectionStatusBanner(),
                  Expanded(
                    child: MediaQuery.removePadding(
                      context: context,
                      removeTop: !isConnected,
                      child: isWide
                          ? Row(
                              children: <Widget>[
                                NavigationRail(
                                  selectedIndex: selectedDestIndex,
                                  onDestinationSelected: onSelectDest,
                                  backgroundColor: tokens.surfaceElevated,
                                  indicatorColor: tokens.brandSoftBg,
                                  labelType: NavigationRailLabelType.all,
                                  leading: Padding(
                                    padding: const EdgeInsets.only(
                                      top: 12,
                                      bottom: 16,
                                    ),
                                    child: Column(
                                      children: <Widget>[
                                        const EvaBrandLogo(size: 40),
                                        const SizedBox(height: 8),
                                        if (!isAdmin) ...<Widget>[
                                          EvaStatusBadge(
                                            label: i18n.t('role_staff_badge'),
                                            background: tokens.brandSoftBg,
                                            foreground: tokens.brandPrimary,
                                          ),
                                          const SizedBox(height: 6),
                                        ],
                                        Tooltip(
                                          message: i18n.t(
                                            'storefront_status_card',
                                          ),
                                          child: InkWell(
                                            borderRadius: BorderRadius.circular(
                                              999,
                                            ),
                                            onTap: !isAdmin
                                                ? null
                                                : () {
                                                    unawaited(
                                                      HapticFeedback.mediumImpact(),
                                                    );
                                                    unawaited(
                                                      ref
                                                          .read(
                                                            catalogProvider
                                                                .notifier,
                                                          )
                                                          .toggleCanteenOpen(),
                                                    );
                                                  },
                                            child: EvaStatusBadge(
                                              label: isOpen
                                                  ? i18n.t('canteen_open_badge')
                                                  : i18n.t(
                                                      'canteen_closed_badge',
                                                    ),
                                              background: isOpen
                                                  ? tokens.statusDeliveredBg
                                                  : tokens.statusClosedBg,
                                              foreground: isOpen
                                                  ? tokens.statusDeliveredFg
                                                  : tokens.statusClosedFg,
                                              pulsing: isOpen,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  destinations: <NavigationRailDestination>[
                                    NavigationRailDestination(
                                      icon: Badge(
                                        isLabelVisible: activeKdsCount > 0,
                                        label: Text('$activeKdsCount'),
                                        child: const Icon(
                                          Icons.kitchen_outlined,
                                        ),
                                      ),
                                      selectedIcon: Badge(
                                        isLabelVisible: activeKdsCount > 0,
                                        label: Text('$activeKdsCount'),
                                        child: const Icon(
                                          Icons.kitchen_rounded,
                                        ),
                                      ),
                                      label: Text(i18n.t('admin_kds_tab')),
                                    ),
                                    if (isAdmin) ...<NavigationRailDestination>[
                                      NavigationRailDestination(
                                        icon: const Icon(
                                          Icons.inventory_2_outlined,
                                        ),
                                        selectedIcon: const Icon(
                                          Icons.inventory_2_rounded,
                                        ),
                                        label: Text(i18n.t('admin_catalog_tab')),
                                      ),
                                      NavigationRailDestination(
                                        icon: const Icon(
                                          Icons.insights_outlined,
                                        ),
                                        selectedIcon: const Icon(
                                          Icons.insights_rounded,
                                        ),
                                        label: Text(
                                          i18n.t('admin_analytics_tab'),
                                        ),
                                      ),
                                      NavigationRailDestination(
                                        icon: const Icon(
                                          Icons.account_balance_wallet_outlined,
                                        ),
                                        selectedIcon: const Icon(
                                          Icons.account_balance_wallet_rounded,
                                        ),
                                        label: Text(i18n.t('admin_ops_tab')),
                                      ),
                                    ],
                                    NavigationRailDestination(
                                      icon: const Icon(Icons.tune_outlined),
                                      selectedIcon: const Icon(
                                        Icons.tune_rounded,
                                      ),
                                      label: Text(i18n.t('nav_settings')),
                                    ),
                                  ],
                                ),
                                VerticalDivider(
                                  width: 1,
                                  color: tokens.borderSubtle,
                                ),
                                Expanded(child: animatedBody),
                              ],
                            )
                          : EvaNavScrollTracker(
                              currentIndex: selectedDestIndex,
                              behavior: navBehavior,
                              builder: (BuildContext context, bool showLabels) =>
                                  Stack(
                                    fit: StackFit.expand,
                                    children: <Widget>[
                                      animatedBody,
                                      Positioned(
                                        left: 0,
                                        right: 0,
                                        bottom: 0,
                                        child: EvaFloatingNavBar(
                                          selectedIndex: selectedDestIndex,
                                          showLabels: showLabels,
                                          onDestinationSelected: onSelectDest,
                                          items: <EvaFloatingNavItem>[
                                            EvaFloatingNavItem(
                                              icon: Icons.kitchen_outlined,
                                              selectedIcon:
                                                  Icons.kitchen_rounded,
                                              label: i18n.t('admin_kds_tab'),
                                              badgeCount: activeKdsCount,
                                            ),
                                            if (isAdmin) ...<EvaFloatingNavItem>[
                                              EvaFloatingNavItem(
                                                icon:
                                                    Icons.inventory_2_outlined,
                                                selectedIcon:
                                                    Icons.inventory_2_rounded,
                                                label: i18n.t(
                                                  'admin_catalog_tab',
                                                ),
                                              ),
                                              EvaFloatingNavItem(
                                                icon: Icons.insights_outlined,
                                                selectedIcon:
                                                    Icons.insights_rounded,
                                                label: i18n.t(
                                                  'admin_analytics_tab',
                                                ),
                                              ),
                                              EvaFloatingNavItem(
                                                icon: Icons
                                                    .account_balance_wallet_outlined,
                                                selectedIcon: Icons
                                                    .account_balance_wallet_rounded,
                                                label: i18n.t('admin_ops_tab'),
                                              ),
                                            ],
                                            EvaFloatingNavItem(
                                              icon: Icons.tune_outlined,
                                              selectedIcon: Icons.tune_rounded,
                                              label: i18n.t('nav_settings'),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ],
                                  ),
                            ),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}
