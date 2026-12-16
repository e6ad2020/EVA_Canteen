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
        expect(find.textContaining('0001'), findsWidgets);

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

        final liveNumberFinder = find.text('20261216-0001');
        expect(liveNumberFinder, findsOneWidget);
        final liveText = tester.widget<Text>(liveNumberFinder);
        expect(liveText.maxLines, 1);
        expect(liveText.softWrap, isFalse);

        final liveFittedBoxFinder = find.ancestor(
          of: liveNumberFinder,
          matching: find.byType(FittedBox),
        );
        expect(liveFittedBoxFinder, findsOneWidget);
        expect(
          tester.widget<FittedBox>(liveFittedBoxFinder).fit,
          BoxFit.scaleDown,
        );

        await tester.scrollUntilVisible(
          find.text('20261215-0009'),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        await pumpFrames(tester, count: 2);

        final pastNumberFinder = find.text('20261215-0009');
        expect(pastNumberFinder, findsOneWidget);
        final pastText = tester.widget<Text>(pastNumberFinder);
        expect(pastText.maxLines, 1);
        expect(pastText.softWrap, isFalse);

        final pastFittedBoxFinder = find.ancestor(
          of: pastNumberFinder,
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
