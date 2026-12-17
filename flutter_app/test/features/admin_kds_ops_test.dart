import 'package:eva_canteen/app/app_router.dart';
import 'package:eva_canteen/core/localization/eva_i18n.dart';
import 'package:eva_canteen/core/models/domain_models.dart';
import 'package:eva_canteen/core/storage/token_storage.dart';
import 'package:eva_canteen/features/admin/admin_kds_view.dart';
import 'package:eva_canteen/features/admin/state/admin_kds_provider.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../helpers/test_app_harness.dart';

void main() {
  group('Admin KDS Transitions, RBAC Route Guard & Ops Tools', () {
    testWidgets(
      'admin KDS transitions pending -> preparing -> ready -> delivered and displays in Archive',
      (WidgetTester tester) async {
        const i18n = EvaTranslator(
          langCode: 'en',
          cmsTranslations: <String, Map<String, String>>{},
        );
        final env = await pumpEvaApp(
          tester,
          initialTokens: const AuthTokens(
            accessToken: 'access-admin-1',
            refreshToken: 'refresh-admin-1',
            expiresIn: 900,
          ),
          viewport: const Size(1100, 900),
        );

        expect(find.text(i18n.t('admin_kds_title')), findsOneWidget);
        expect(find.text(i18n.t('status_pending')), findsWidgets);
        expect(find.text(i18n.t('status_preparing')), findsWidgets);
        expect(find.text(i18n.t('status_ready')), findsWidgets);
        expect(find.text('#001'), findsWidgets);
        expect(find.text('ORD-261216-001'), findsWidgets);

        // Advance pending -> preparing
        await tester.tap(find.text(i18n.t('kds_start_preparing')).first);
        await pumpFrames(tester);
        expect(
          env.backend.requests.any(
            (r) =>
                r.method == 'PATCH' &&
                r.uri.path == '/api/v1/admin/orders/ord-pending-1/status' &&
                r.bodyJson?['status'] == 'preparing',
          ),
          isTrue,
        );

        // Advance preparing -> ready (stays visible in Ready column on Live screen)
        await tester.tap(find.text(i18n.t('kds_mark_ready')).first);
        await pumpFrames(tester);
        expect(
          env.backend.requests.any(
            (r) =>
                r.method == 'PATCH' &&
                r.uri.path == '/api/v1/admin/orders/ord-pending-1/status' &&
                r.bodyJson?['status'] == 'ready',
          ),
          isTrue,
        );
        expect(find.text('#001'), findsWidgets);
        expect(find.text(i18n.t('kds_mark_delivered')), findsOneWidget);

        // Advance ready -> delivered (disappears from Live screen into Archive)
        await tester.tap(find.text(i18n.t('kds_mark_delivered')).first);
        await pumpFrames(tester);
        expect(
          env.backend.requests.any(
            (r) =>
                r.method == 'PATCH' &&
                r.uri.path == '/api/v1/admin/orders/ord-pending-1/status' &&
                r.bodyJson?['status'] == 'delivered',
          ),
          isTrue,
        );
        expect(find.text('ORD-261216-001'), findsNothing);

        // Switch to Archive view
        await tester.tap(find.text(i18n.t('kds_archive_toggle')).first);
        await pumpFrames(tester);
        expect(find.text('#001'), findsWidgets);
        expect(find.text('ORD-261216-001'), findsWidgets);
        expect(find.text('#009'), findsWidgets);
        expect(find.text('ORD-261215-009'), findsWidgets);
        expect(find.text(i18n.t('status_delivered')), findsWidgets);
      },
    );

    testWidgets('staff role attempting /admin/ops is redirected to /admin/kds', (
      WidgetTester tester,
    ) async {
      const i18n = EvaTranslator(
          langCode: 'en',
          cmsTranslations: <String, Map<String, String>>{},
        );
      await pumpEvaApp(
        tester,
        initialTokens: const AuthTokens(
          accessToken: 'access-staff-1',
          refreshToken: 'refresh-staff-1',
          expiresIn: 900,
        ),
        viewport: const Size(1100, 900),
      );

      final element = tester.element(find.byType(Scaffold).first);
      final container = ProviderScope.containerOf(element);
      container.read(appRouterProvider).go('/admin/ops');
      await pumpFrames(tester);

      expect(find.text(i18n.t('admin_kds_title')), findsOneWidget);
      expect(find.text(i18n.t('admin_ops_title')), findsNothing);
    });

    testWidgets(
      'admin Ops adjusts wallet with Idempotency-Key and runs dry-run catalog import',
      (WidgetTester tester) async {
        const i18n = EvaTranslator(
          langCode: 'en',
          cmsTranslations: <String, Map<String, String>>{},
        );
        final env = await pumpEvaApp(
          tester,
          initialTokens: const AuthTokens(
            accessToken: 'access-admin-1',
            refreshToken: 'refresh-admin-1',
            expiresIn: 900,
          ),
          viewport: const Size(1100, 900),
        );

        // Navigate to Ops & Wallets tab.
        await tester.tap(find.text(i18n.t('admin_ops_tab')).first);
        await pumpFrames(tester);

        expect(find.text(i18n.t('admin_ops_title')), findsOneWidget);
        expect(find.text('student@eva.edu'), findsWidgets);

        // Open Top up dialog for student@eva.edu
        await tester.tap(find.text(i18n.t('wallet_add')).first);
        await pumpFrames(tester);
        await tester.tap(
          find.widgetWithText(FilledButton, i18n.t('save_cta')).last,
        );
        await pumpFrames(tester);

        final adjCalls = env.backend.requests
            .where(
              (r) =>
                  r.method == 'POST' &&
                  r.uri.path == '/api/v1/admin/wallets/user-student/adjust',
            )
            .toList(growable: false);
        expect(adjCalls.length, 1);
        expect(adjCalls.first.headers['idempotency-key'], isNotEmpty);

        // Scroll to Catalog Backup & test Dry Run import.
        await tester.drag(find.byType(ListView).first, const Offset(0, -500));
        await pumpFrames(tester);

        await tester.tap(find.text('Import JSON'));
        await pumpFrames(tester);

        final pasteField = find.byType(TextField).last;
        await tester.enterText(
          pasteField,
          '{"categories": [], "products": [], "bundles": []}',
        );
        await tester.tap(find.text('Dry Run'));
        await pumpFrames(tester);

        expect(find.textContaining('Dry-run valid:'), findsOneWidget);
        expect(
          env.backend.requests.any(
            (r) =>
                r.method == 'POST' &&
                r.uri.path == '/api/v1/admin/config/import' &&
                r.bodyJson?['dryRun'] == true,
          ),
          isTrue,
        );
      },
    );

    test('AdminKdsNotifier sorts pending, preparing, and ready orders and updates activeKdsCount', () async {
      final container = await createTestContainer(
        initialTokens: const AuthTokens(
          accessToken: 'access-admin-1',
          refreshToken: 'refresh-admin-1',
          expiresIn: 900,
        ),
      );
      addTearDown(container.dispose);

      await waitForAuthHydration(container);
      final kdsNotifier = container.read(adminKdsProvider.notifier);
      await kdsNotifier.refresh();
      var kds = container.read(adminKdsProvider);
      expect(kds.pendingOrders.length, 1);
      expect(kds.preparingOrders, isEmpty);
      expect(kds.readyOrders, isEmpty);
      expect(kds.activeKdsCount, 1);
      expect(kds.pendingOrders.first.orderNumber, 'ORD-261216-001');
      expect(kds.pendingOrders.first.pickupCode, '#001');

      await kdsNotifier.updateOrderStatus(
        orderId: 'ord-pending-1',
        status: OrderStatus.preparing,
      );
      kds = container.read(adminKdsProvider);
      expect(kds.preparingOrders.length, 1);
      expect(kds.activeKdsCount, 1);

      await kdsNotifier.updateOrderStatus(
        orderId: 'ord-pending-1',
        status: OrderStatus.ready,
      );
      kds = container.read(adminKdsProvider);
      expect(kds.preparingOrders, isEmpty);
      expect(kds.readyOrders.length, 1);
      expect(kds.activeKdsCount, 1);

      await kdsNotifier.updateOrderStatus(
        orderId: 'ord-pending-1',
        status: OrderStatus.delivered,
      );
      kds = container.read(adminKdsProvider);
      expect(kds.readyOrders, isEmpty);
      expect(kds.deliveredOrders.length, 1);
      expect(kds.activeKdsCount, 0);
    });

    testWidgets(
      'KDS order card aligns header actions flush with trailing card edge on narrow phones',
      (WidgetTester tester) async {
        await pumpEvaApp(
          tester,
          initialTokens: const AuthTokens(
            accessToken: 'access-admin-1',
            refreshToken: 'refresh-admin-1',
            expiresIn: 900,
          ),
          viewport: const Size(360, 800),
        );

        final menuBtnFinder = find.byType(PopupMenuButton<OrderStatus>).first;
        final cancelBtnFinder = find
            .ancestor(
              of: find.byIcon(Icons.cancel_outlined).first,
              matching: find.byType(IconButton),
            )
            .first;

        final menuRect = tester.getRect(menuBtnFinder);
        final cancelRect = tester.getRect(cancelBtnFinder);
        expect(
          (cancelRect.right - menuRect.right).abs(),
          lessThanOrEqualTo(2.0),
        );

        final qtyRect = tester.getRect(find.text('1×').first);
        final priceRect = tester.getRect(find.textContaining('25').first);
        expect(
          (qtyRect.center.dy - priceRect.center.dy).abs(),
          lessThanOrEqualTo(3.0),
        );
        expect(tester.takeException(), isNull);
      },
    );

    test('formatKdsElapsedDuration formats sub-hour as M:SS and 1h+ as H:MM:SS', () {
      expect(formatKdsElapsedDuration(const Duration(seconds: -5)), '0:00');
      expect(formatKdsElapsedDuration(Duration.zero), '0:00');
      expect(formatKdsElapsedDuration(const Duration(seconds: 9)), '0:09');
      expect(
        formatKdsElapsedDuration(const Duration(minutes: 2, seconds: 22)),
        '2:22',
      );
      expect(
        formatKdsElapsedDuration(const Duration(minutes: 59, seconds: 59)),
        '59:59',
      );
      expect(formatKdsElapsedDuration(const Duration(hours: 1)), '1:00:00');
      expect(
        formatKdsElapsedDuration(const Duration(minutes: 399, seconds: 21)),
        '6:39:21',
      );
      expect(
        formatKdsElapsedDuration(
          const Duration(hours: 25, minutes: 4, seconds: 7),
        ),
        '25:04:07',
      );
    });
  });
}
