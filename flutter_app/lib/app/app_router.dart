import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../core/models/domain_models.dart';
import '../core/notifications/notification_providers.dart';
import '../features/admin/admin_analytics_view.dart';
import '../features/admin/admin_catalog_studio_view.dart';
import '../features/admin/admin_kds_view.dart';
import '../features/admin/admin_ops_wallet_view.dart';
import '../features/admin/admin_shell_screen.dart';
import '../features/auth/state/auth_provider.dart';
import '../features/auth/welcome_auth_screen.dart';
import '../features/settings/shared_settings_view.dart';
import '../features/student/student_menu_view.dart';
import '../features/student/student_orders_view.dart';
import '../features/student/student_shell_screen.dart';

final _kRouteFadeTween = Tween<double>(
  begin: 0.0,
  end: 1.0,
).chain(CurveTween(curve: Curves.easeOutCubic));

final _kRouteScaleTween = Tween<double>(
  begin: 0.985,
  end: 1.0,
).chain(CurveTween(curve: Curves.easeOutCubic));

CustomTransitionPage<void> _buildEvaTransitionPage({
  required LocalKey key,
  required Widget child,
}) {
  return CustomTransitionPage<void>(
    key: key,
    transitionDuration: const Duration(milliseconds: 240),
    reverseTransitionDuration: const Duration(milliseconds: 200),
    child: RepaintBoundary(child: child),
    transitionsBuilder:
        (
          BuildContext context,
          Animation<double> animation,
          Animation<double> secondaryAnimation,
          Widget pageChild,
        ) {
          return FadeTransition(
            opacity: _kRouteFadeTween.animate(animation),
            child: ScaleTransition(
              scale: _kRouteScaleTween.animate(animation),
              child: pageChild,
            ),
          );
        },
  );
}

final appRouterProvider = Provider<GoRouter>((Ref ref) {
  final authRefresh = ValueNotifier<AuthState>(ref.read(authProvider));

  final initialAuth = authRefresh.value;
  final initialPending = ref.read(pendingDeepLinkProvider);
  String initialLocation;
  if (!initialAuth.isAuthenticated && !initialAuth.isGuest) {
    initialLocation = '/welcome';
  } else if (initialAuth.isOperator) {
    initialLocation = '/admin/kds';
    if (initialPending != null) {
      unawaited(
        Future<void>.microtask(
          () => ref.read(pendingDeepLinkProvider.notifier).clear(),
        ),
      );
    }
  } else if (initialPending != null && initialPending.isNotEmpty) {
    initialLocation = initialPending;
    unawaited(
      Future<void>.microtask(
        () => ref.read(pendingDeepLinkProvider.notifier).clear(),
      ),
    );
  } else {
    initialLocation = '/menu';
  }

  final router = GoRouter(
    initialLocation: initialLocation,
    refreshListenable: authRefresh,
    redirect: (BuildContext context, GoRouterState state) {
      final auth = authRefresh.value;
      final loc = state.matchedLocation;

      if (loc == '/') {
        if (!auth.isAuthenticated && !auth.isGuest) {
          return '/welcome';
        }
        return auth.isOperator ? '/admin/kds' : '/menu';
      }

      if (auth.isHydrating) {
        return null;
      }

      if (!auth.isAuthenticated && !auth.isGuest && loc != '/welcome') {
        return '/welcome';
      }

      if (loc == '/welcome' && auth.isAuthenticated) {
        return auth.isOperator ? '/admin/kds' : '/menu';
      }

      if (loc.startsWith('/admin')) {
        if (!auth.isAuthenticated) {
          return auth.isGuest ? '/menu' : '/welcome';
        }
        if (!auth.isOperator) {
          return '/menu';
        }
        if (auth.role == UserRole.staff &&
            (loc.startsWith('/admin/catalog') ||
                loc.startsWith('/admin/analytics') ||
                loc.startsWith('/admin/ops'))) {
          return '/admin/kds';
        }
      }

      return null;
    },
    routes: <RouteBase>[
      GoRoute(
        path: '/welcome',
        pageBuilder: (BuildContext context, GoRouterState state) {
          return _buildEvaTransitionPage(
            key: state.pageKey,
            child: const WelcomeAuthScreen(),
          );
        },
      ),
      StatefulShellRoute.indexedStack(
        pageBuilder:
            (
              BuildContext context,
              GoRouterState state,
              StatefulNavigationShell navigationShell,
            ) {
              return _buildEvaTransitionPage(
                key: state.pageKey,
                child: StudentShellScreen(navigationShell: navigationShell),
              );
            },
        branches: <StatefulShellBranch>[
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/menu',
                builder: (BuildContext context, GoRouterState state) =>
                    const StudentMenuView(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/orders',
                builder: (BuildContext context, GoRouterState state) =>
                    StudentOrdersView(
                      highlightedOrderId: state.uri.queryParameters['orderId'],
                    ),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/settings',
                builder: (BuildContext context, GoRouterState state) =>
                    const SharedSettingsView(),
              ),
            ],
          ),
        ],
      ),
      StatefulShellRoute.indexedStack(
        pageBuilder:
            (
              BuildContext context,
              GoRouterState state,
              StatefulNavigationShell navigationShell,
            ) {
              return _buildEvaTransitionPage(
                key: state.pageKey,
                child: AdminShellScreen(navigationShell: navigationShell),
              );
            },
        branches: <StatefulShellBranch>[
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/admin/kds',
                builder: (BuildContext context, GoRouterState state) =>
                    const AdminKdsView(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/admin/catalog',
                builder: (BuildContext context, GoRouterState state) =>
                    const AdminCatalogStudioView(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/admin/analytics',
                builder: (BuildContext context, GoRouterState state) =>
                    const AdminAnalyticsView(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/admin/ops',
                builder: (BuildContext context, GoRouterState state) =>
                    const AdminOpsWalletView(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/admin/settings',
                builder: (BuildContext context, GoRouterState state) =>
                    const SharedSettingsView(),
              ),
            ],
          ),
        ],
      ),
    ],
  );

  void consumePendingIfReady(AuthState auth, String? pending) {
    final user = auth.user;
    if (pending == null || pending.isEmpty || user == null) {
      return;
    }
    if (user.role == UserRole.student) {
      unawaited(
        Future<void>.microtask(
          () => ref.read(pendingDeepLinkProvider.notifier).clear(),
        ),
      );
      router.go(pending);
    } else if (user.isOperator) {
      unawaited(
        Future<void>.microtask(
          () => ref.read(pendingDeepLinkProvider.notifier).clear(),
        ),
      );
    }
  }

  ref.listen<AuthState>(authProvider, (AuthState? _, AuthState next) {
    authRefresh.value = next;
    consumePendingIfReady(next, ref.read(pendingDeepLinkProvider));
  });
  ref.listen<String?>(pendingDeepLinkProvider, (String? _, String? next) {
    consumePendingIfReady(authRefresh.value, next);
  });
  ref.onDispose(() {
    authRefresh.dispose();
    router.dispose();
  });

  return router;
});
