import 'package:eva_canteen/core/localization/eva_i18n.dart';
import 'package:eva_canteen/core/storage/token_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../helpers/test_app_harness.dart';

void main() {
  group('Student Menu, Server Quote & Idempotent Checkout', () {
    testWidgets(
      'displays catalog items with isUnlimited status and unlocks bundle discount via /orders/quote',
      (WidgetTester tester) async {
        const i18n = EvaTranslator(
          langCode: 'en',
          cmsTranslations: <String, Map<String, String>>{},
        );
        final env = await pumpEvaApp(
          tester,
          initialTokens: const AuthTokens(
            accessToken: 'access-student-1',
            refreshToken: 'refresh-student-1',
            expiresIn: 900,
          ),
          viewport: const Size(900, 900),
        );

        expect(find.text('Classic Burger'), findsOneWidget);
        expect(find.text('Orange Juice'), findsOneWidget);
        expect(find.text('Spring Water'), findsOneWidget);
        expect(find.text('4 left'), findsOneWidget);

        // Open unlimited product detail sheet and verify Unlimited stock label.
        final waterFinder = find.text('Spring Water');
        await tester.scrollUntilVisible(
          waterFinder,
          200,
          scrollable: find.byType(Scrollable).first,
        );
        await pumpFrames(tester, count: 2);
        await tester.tap(waterFinder);
        await pumpFrames(tester);
        expect(find.text(i18n.t('unlimited_stock')), findsOneWidget);
        await tester.tapAt(const Offset(10, 10));
        await pumpFrames(tester);

        // Scroll back to top so Classic Burger and Orange Juice cards are visible.
        await tester.drag(find.byType(Scrollable).first, const Offset(0, 500));
        await pumpFrames(tester, count: 2);

        // Add Classic Burger + Orange Juice to trigger Burger & Juice Combo (15% off: 40 -> 34).
        final addButtons = find.text(i18n.t('add_button'));
        expect(addButtons, findsAtLeastNWidgets(2));
        await tester.tap(addButtons.at(0));
        await pumpFrames(tester, count: 2);
        await tester.tap(find.text(i18n.t('add_button')).at(1));
        await tester.pump(const Duration(milliseconds: 300));
        await pumpFrames(tester, count: 3);

        // Verify /orders/quote ran against backend.
        expect(
          env.backend.requests.any(
            (r) => r.method == 'POST' && r.uri.path == '/api/v1/orders/quote',
          ),
          isTrue,
        );

        // Open CartCheckoutSheet.
        expect(
          find.byKey(const ValueKey('checkout_dock_visible')),
          findsOneWidget,
        );
        await tester.tap(find.byKey(const ValueKey('checkout_dock_visible')));
        await pumpFrames(tester);

        expect(find.byKey(const ValueKey('cart_populated_view')), findsOneWidget);
        expect(find.textContaining('34'), findsWidgets);

        // Place order via Wallet.
        await tester.tap(find.byKey(const ValueKey('cart_confirm_order_btn')));
        await pumpFrames(tester);

        final orderCalls = env.backend.requests
            .where((r) => r.method == 'POST' && r.uri.path == '/api/v1/orders')
            .toList(growable: false);
        expect(orderCalls.length, 1);
        final idemKey = orderCalls.first.headers['idempotency-key'] ?? '';
        expect(idemKey, isNotEmpty);

        // Should have routed cleanly to Orders view with the newly placed ticket.
        expect(find.byKey(const ValueKey('live_pickup_pass_card')), findsOneWidget);
      },
    );
  });
}
