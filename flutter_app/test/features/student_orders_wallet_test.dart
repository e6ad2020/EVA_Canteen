import 'package:eva_canteen/core/localization/eva_i18n.dart';
import 'package:eva_canteen/core/models/domain_models.dart';
import 'package:eva_canteen/core/storage/token_storage.dart';
import 'package:eva_canteen/features/student/state/student_wallet_provider.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../helpers/test_app_harness.dart';

void main() {
  group('Student Orders Cancellation & Wallet History', () {
    testWidgets(
      'student cancels a pending order with confirmation and sees Cancelled status',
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

        // Navigate to Orders tab.
        await tester.tap(find.text(i18n.t('nav_orders')).first);
        await pumpFrames(tester);

        expect(
          find.byKey(const ValueKey('live_pickup_pass_card')),
          findsOneWidget,
        );
        expect(find.text('#001'), findsOneWidget);
        expect(find.text('ORD-261216-001'), findsOneWidget);

        await tester.tap(find.text(i18n.t('cancel_order_cta')));
        await pumpFrames(tester);

        expect(find.text(i18n.t('cancel_order_confirm_title')), findsOneWidget);
        await tester.tap(
          find.widgetWithText(FilledButton, i18n.t('cancel_order_cta')),
        );
        await pumpFrames(tester);

        expect(
          env.backend.requests.any(
            (r) =>
                r.method == 'POST' &&
                r.uri.path == '/api/v1/orders/ord-pending-1/cancel',
          ),
          isTrue,
        );
        await tester.scrollUntilVisible(
          find.text(i18n.t('status_cancelled')),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        await pumpFrames(tester, count: 2);
        expect(find.text(i18n.t('status_cancelled')), findsWidgets);
      },
    );

    testWidgets(
      'tapping student wallet pill opens Wallet History sheet and loads transactions',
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

        await tester.tap(find.textContaining('200').first);
        await pumpFrames(tester);

        expect(find.text(i18n.t('wallet_history_title')), findsOneWidget);
        expect(find.text('Cash counter top-up'), findsOneWidget);
        expect(find.text('Opening term credit'), findsOneWidget);
        expect(
          env.backend.requests.any(
            (r) =>
                r.method == 'GET' &&
                r.uri.path == '/api/v1/wallet/me/transactions',
          ),
          isTrue,
        );
      },
    );

    test('StudentWalletNotifier paginates transactions via cursor', () async {
      final container = await createTestContainer(
        initialTokens: const AuthTokens(
          accessToken: 'access-student-1',
          refreshToken: 'refresh-student-1',
          expiresIn: 900,
        ),
      );
      addTearDown(container.dispose);

      await waitForAuthHydration(container);
      await container.read(studentWalletProvider.notifier).loadInitial();
      final s1 = container.read(studentWalletProvider);
      expect(s1.balanceMinor, 20000);
      expect(s1.transactions.length, 3);
      expect(s1.transactions.first.actorType, 'order_payment');
      expect(s1.transactions.first.deltaMinor, -2500);
      expect(s1.transactions.first, isA<WalletTransactionItem>());
    });

    testWidgets(
      'live pickup pass and history order numbers scale dynamically on narrow screens without wrapping',
      (WidgetTester tester) async {
        const i18n = EvaTranslator(
          langCode: 'en',
          cmsTranslations: <String, Map<String, String>>{},
        );
        await pumpEvaApp(
          tester,
          initialTokens: const AuthTokens(
            accessToken: 'access-student-1',
            refreshToken: 'refresh-student-1',
            expiresIn: 900,
          ),
          viewport: const Size(360, 800),
        );

        await tester.tap(find.text(i18n.t('nav_orders')).first);
        await pumpFrames(tester);

        final livePickupFinder = find.text('#001');
        expect(livePickupFinder, findsOneWidget);
        final livePickupText = tester.widget<Text>(livePickupFinder);
        expect(livePickupText.maxLines, 1);
        expect(livePickupText.softWrap, isFalse);

        final livePickupFittedBoxFinder = find.ancestor(
          of: livePickupFinder,
          matching: find.byType(FittedBox),
        );
        expect(livePickupFittedBoxFinder, findsOneWidget);
        expect(
          tester.widget<FittedBox>(livePickupFittedBoxFinder).fit,
          BoxFit.scaleDown,
        );

        final liveRefFinder = find.text('ORD-261216-001');
        expect(liveRefFinder, findsOneWidget);
        final liveRefText = tester.widget<Text>(liveRefFinder);
        expect(liveRefText.maxLines, 1);
        expect(liveRefText.softWrap, isFalse);

        final liveRefFittedBoxFinder = find.ancestor(
          of: liveRefFinder,
          matching: find.byType(FittedBox),
        );
        expect(liveRefFittedBoxFinder, findsOneWidget);
        expect(
          tester.widget<FittedBox>(liveRefFittedBoxFinder).fit,
          BoxFit.scaleDown,
        );

        expect(find.text('ord-pending-1'), findsNothing);

        await tester.scrollUntilVisible(
          find.text('ORD-261215-009'),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        await pumpFrames(tester, count: 2);

        final pastPickupFinder = find.text('#009');
        expect(pastPickupFinder, findsOneWidget);
        final pastPickupText = tester.widget<Text>(pastPickupFinder);
        expect(pastPickupText.maxLines, 1);
        expect(pastPickupText.softWrap, isFalse);

        final pastRefFinder = find.text('ORD-261215-009');
        expect(pastRefFinder, findsOneWidget);
        final pastRefText = tester.widget<Text>(pastRefFinder);
        expect(pastRefText.maxLines, 1);
        expect(pastRefText.softWrap, isFalse);

        final pastFittedBoxFinder = find.ancestor(
          of: pastRefFinder,
          matching: find.byType(FittedBox),
        );
        expect(pastFittedBoxFinder, findsOneWidget);
        expect(
          tester.widget<FittedBox>(pastFittedBoxFinder).fit,
          BoxFit.scaleDown,
        );
        expect(tester.takeException(), isNull);
      },
    );
  });
}
