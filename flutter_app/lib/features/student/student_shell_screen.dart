import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/network/eva_realtime_client.dart';
import '../../core/notifications/notification_providers.dart';
import '../../core/state/app_preferences_provider.dart';
import '../../core/state/i18n_provider.dart';
import '../../core/state/network_providers.dart';
import '../../core/state/ui_notice_provider.dart';
import '../../design_system/eva_theme.dart';
import '../../design_system/widgets/eva_widgets.dart';
import 'state/student_orders_provider.dart';

class StudentShellScreen extends ConsumerWidget {
  const StudentShellScreen({super.key, required this.navigationShell});

  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tokens = EvaTokens.of(context);
    final i18n = ref.watch(i18nProvider);
    final navBehavior = ref.watch(
      appPreferencesProvider.select((AppPreferencesState p) => p.navBarBehavior),
    );
    final hasLiveInFlight = ref.watch(
      studentOrdersProvider.select(
        (StudentOrdersState s) => s.liveOrders.isNotEmpty,
      ),
    );

    ref
        .read(notificationControllerProvider.notifier)
        .setViewingOrdersTab(navigationShell.currentIndex == 1);

    ref.listen<UiNotice?>(uiNoticeProvider, (UiNotice? prev, UiNotice? next) {
      if (next != null && next.id != prev?.id) {
        if (next.isCelebration) {
          HapticFeedback.heavyImpact().ignore();
          SystemSound.play(SystemSoundType.alert).ignore();
        }
        final targetOrderId = next.orderId;
        final showViewAction =
            next.isCelebration &&
            navigationShell.currentIndex != 1 &&
            targetOrderId != null &&
            targetOrderId.isNotEmpty;
        final messenger = ScaffoldMessenger.of(context);
        messenger.hideCurrentSnackBar();
        messenger.showSnackBar(
          SnackBar(
            behavior: SnackBarBehavior.floating,
            dismissDirection: DismissDirection.horizontal,
            elevation: 6,
            margin: EvaFloatingNavBar.snackBarInsetPadding(context),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(16),
            ),
            backgroundColor: next.isError
                ? tokens.statusClosedFg
                : (next.isCelebration ? const Color(0xFF059669) : null),
            content: next.isCelebration
                ? Row(
                    children: [
                      Container(
                        width: 30,
                        height: 30,
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.18),
                          shape: BoxShape.circle,
                        ),
                        child: const Icon(
                          Icons.restaurant_rounded,
                          color: Colors.white,
                          size: 17,
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text(
                          next.message,
                          style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    ],
                  )
                : Text(next.message),
            action: showViewAction
                ? SnackBarAction(
                    label: i18n.t('notifications_view_order_cta'),
                    textColor: Colors.white,
                    onPressed: () {
                      context.go(
                        '/orders?orderId=${Uri.encodeQueryComponent(targetOrderId)}',
                      );
                    },
                  )
                : null,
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

    return Theme(
      data: navSafeTheme,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final isWide =
              constraints.maxWidth >= EvaFloatingNavBar.shellWideBreakpoint;

          return Scaffold(
          body: EvaScaffoldBackground(
            child: Column(
              children: [
                const ConnectionStatusBanner(),
                Expanded(
                  child: MediaQuery.removePadding(
                    context: context,
                    removeTop: !isConnected,
                    child: isWide
                        ? Row(
                            children: [
                              SafeArea(
                                right: false,
                                child: NavigationRail(
                                  selectedIndex: navigationShell.currentIndex,
                                  onDestinationSelected: (idx) {
                                    HapticFeedback.selectionClick();
                                    navigationShell.goBranch(idx);
                                  },
                                  labelType: NavigationRailLabelType.all,
                                  minWidth: 88,
                                  leading: const Padding(
                                    padding: EdgeInsets.symmetric(vertical: 14),
                                    child: EvaBrandLogo(size: 40),
                                  ),
                                  destinations: [
                                    NavigationRailDestination(
                                      icon: const Icon(
                                        Icons.restaurant_menu_outlined,
                                      ),
                                      selectedIcon: const Icon(
                                        Icons.restaurant_menu_rounded,
                                      ),
                                      label: Text(i18n.t('nav_menu')),
                                    ),
                                    NavigationRailDestination(
                                      icon: Badge(
                                        isLabelVisible: hasLiveInFlight,
                                        child: const Icon(
                                          Icons.confirmation_number_outlined,
                                        ),
                                      ),
                                      selectedIcon: Badge(
                                        isLabelVisible: hasLiveInFlight,
                                        child: const Icon(
                                          Icons.confirmation_number_rounded,
                                        ),
                                      ),
                                      label: Text(i18n.t('nav_orders')),
                                    ),
                                    NavigationRailDestination(
                                      icon: const Icon(Icons.tune_outlined),
                                      selectedIcon: const Icon(
                                        Icons.tune_rounded,
                                      ),
                                      label: Text(i18n.t('nav_settings')),
                                    ),
                                  ],
                                ),
                              ),
                              VerticalDivider(
                                width: 1,
                                color: tokens.borderSubtle,
                              ),
                              Expanded(child: animatedBody),
                            ],
                          )
                        : EvaNavScrollTracker(
                            currentIndex: navigationShell.currentIndex,
                            behavior: navBehavior,
                            builder: (context, showLabels) => Stack(
                              fit: StackFit.expand,
                              children: [
                                animatedBody,
                                Positioned(
                                  left: 0,
                                  right: 0,
                                  bottom: 0,
                                  child: EvaFloatingNavBar(
                                    selectedIndex: navigationShell.currentIndex,
                                    showLabels: showLabels,
                                    onDestinationSelected:
                                        navigationShell.goBranch,
                                    items: [
                                      EvaFloatingNavItem(
                                        icon: Icons.restaurant_menu_outlined,
                                        selectedIcon:
                                            Icons.restaurant_menu_rounded,
                                        label: i18n.t('nav_menu'),
                                      ),
                                      EvaFloatingNavItem(
                                        icon:
                                            Icons.confirmation_number_outlined,
                                        selectedIcon:
                                            Icons.confirmation_number_rounded,
                                        label: i18n.t('nav_orders'),
                                        showDotBadge: hasLiveInFlight,
                                      ),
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
