import 'package:eva_canteen/core/localization/eva_i18n.dart';
import 'package:eva_canteen/core/storage/token_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../helpers/test_app_harness.dart';

void main() {
  group('Unified Auth, Registration Validation & RBAC Navigation', () {
    testWidgets(
      'Create account validates min-8 password & mismatch before hitting network',
      (WidgetTester tester) async {
        const i18n = EvaTranslator(
          langCode: 'en',
          cmsTranslations: <String, Map<String, String>>{},
        );
        final env = await pumpEvaApp(
          tester,
          viewport: const Size(360, 800),
        );

        expect(find.text(i18n.t('auth_welcome_back')), findsOneWidget);
        expect(tester.takeException(), isNull);

        await tester.tap(find.text(i18n.t('register_tab')).first);
        await pumpFrames(tester);

        final fields = find.byType(TextField);
        expect(fields, findsNWidgets(3));

        // Short password check
        await tester.enterText(fields.at(0), 'newbie@eva.edu');
        await tester.enterText(fields.at(1), 'short');
        await tester.enterText(fields.at(2), 'short');
        await tester.tap(
          find.widgetWithText(FilledButton, i18n.t('register_cta')),
        );
        await pumpFrames(tester, count: 2);
        expect(find.text(i18n.t('password_min_8_error')), findsOneWidget);
        expect(
          env.backend.requests.where(
            (r) => r.uri.path == '/api/v1/auth/register',
          ),
          isEmpty,
        );

        // Mismatch check
        await tester.enterText(fields.at(1), 'longpassword1');
        await tester.enterText(fields.at(2), 'longpassword2');
        final createBtn = find.widgetWithText(
          FilledButton,
          i18n.t('register_cta'),
        );
        await tester.ensureVisible(createBtn);
        await pumpFrames(tester, count: 2);
        await tester.tap(createBtn);
        await pumpFrames(tester, count: 2);
        expect(find.text(i18n.t('passwords_mismatch_error')), findsOneWidget);
        expect(
          env.backend.requests.where(
            (r) => r.uri.path == '/api/v1/auth/register',
          ),
          isEmpty,
        );
      },
    );

    testWidgets('Student login navigates to /menu and renders catalog', (
      WidgetTester tester,
    ) async {
      const i18n = EvaTranslator(
          langCode: 'en',
          cmsTranslations: <String, Map<String, String>>{},
        );
      await pumpEvaApp(tester);

      final fields = find.byType(TextField);
      await tester.enterText(fields.at(0), 'student@eva.edu');
      await tester.enterText(fields.at(1), 'password123');
      await tester.tap(find.widgetWithText(FilledButton, i18n.t('login_cta')));
      await pumpFrames(tester);

      expect(find.text('Classic Burger'), findsOneWidget);
      expect(find.text(i18n.t('admin_kds_title')), findsNothing);
    });

    testWidgets(
      'Staff login navigates to /admin/kds and restricts non-staff admin tabs',
      (WidgetTester tester) async {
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
          viewport: const Size(900, 900),
        );

        expect(find.text(i18n.t('admin_kds_title')), findsOneWidget);
        expect(find.text(i18n.t('role_staff_badge')), findsOneWidget);
        // Admin-only tabs must not appear for staff.
        expect(find.text(i18n.t('admin_catalog_tab')), findsNothing);
        expect(find.text(i18n.t('admin_analytics_tab')), findsNothing);
        expect(find.text(i18n.t('admin_ops_tab')), findsNothing);
      },
    );

    testWidgets(
      'Guest browse enters /menu cleanly on 360x800 narrow phone without overflow',
      (WidgetTester tester) async {
        const i18n = EvaTranslator(
          langCode: 'en',
          cmsTranslations: <String, Map<String, String>>{},
        );
        await pumpEvaApp(tester, viewport: const Size(360, 800));

        await tester.tap(find.text(i18n.t('browse_menu_guest')));
        await pumpFrames(tester);

        expect(find.text('Classic Burger'), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'language toggle sits parallel to canteen status indicator and mirrors cleanly in RTL',
      (WidgetTester tester) async {
        await pumpEvaApp(tester, viewport: const Size(360, 800));

        final langFinder = find.byKey(
          const ValueKey<String>('welcome_language_toggle'),
        );
        final statusFinder = find.byKey(
          const ValueKey<String>('welcome_canteen_status_badge'),
        );

        expect(langFinder, findsOneWidget);
        expect(statusFinder, findsOneWidget);
        expect(find.text('عربي'), findsOneWidget);

        final langRectLtr = tester.getRect(langFinder);
        final statusRectLtr = tester.getRect(statusFinder);
        expect((langRectLtr.center.dy - statusRectLtr.center.dy).abs(), lessThanOrEqualTo(2.0));
        expect(langRectLtr.right, lessThan(statusRectLtr.left));
        expect(tester.takeException(), isNull);

        await tester.tap(langFinder);
        await pumpFrames(tester);

        expect(find.text('English'), findsOneWidget);
        final langRectRtl = tester.getRect(langFinder);
        final statusRectRtl = tester.getRect(statusFinder);
        expect((langRectRtl.center.dy - statusRectRtl.center.dy).abs(), lessThanOrEqualTo(2.0));
        expect(statusRectRtl.right, lessThan(langRectRtl.left));
        expect(tester.takeException(), isNull);
      },
    );
  });
}
