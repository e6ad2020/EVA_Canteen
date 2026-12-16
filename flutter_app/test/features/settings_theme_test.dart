import 'package:eva_canteen/core/localization/eva_i18n.dart';
import 'package:eva_canteen/core/state/app_preferences_provider.dart';
import 'package:eva_canteen/core/state/network_providers.dart';
import 'package:eva_canteen/core/storage/token_storage.dart';
import 'package:eva_canteen/features/auth/state/auth_provider.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../helpers/test_app_harness.dart';

void main() {
  group('Settings Bundled Assets, Theme/Locale & Origin Switch Wipe', () {
    testWidgets(
      'About Project dialog uses bundled about_project.jpg (no external URL) and toggles EN/AR + Night',
      (WidgetTester tester) async {
        const i18nEn = EvaTranslator(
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
          viewport: const Size(900, 900),
        );

        await tester.tap(find.text(i18nEn.t('nav_settings')).first);
        await pumpFrames(tester);

        // Open About Project modal and verify bundled AssetImage.
        final aboutBtn = find.byKey(const ValueKey('about_project_button'));
        await tester.scrollUntilVisible(
          aboutBtn,
          250,
          scrollable: find.byType(Scrollable).first,
        );
        await pumpFrames(tester, count: 2);
        await tester.tap(aboutBtn);
        await pumpFrames(tester);

        final photoClip = find.byKey(const ValueKey('about_project_photo_clip'));
        expect(photoClip, findsOneWidget);
        final imageWidget = tester.widget<Image>(
          find.descendant(of: photoClip, matching: find.byType(Image)),
        );
        expect(imageWidget.image, isA<AssetImage>());
        expect(
          (imageWidget.image as AssetImage).assetName,
          'assets/images/about_project.jpg',
        );
        expect(imageWidget.fit, BoxFit.cover);

        await tester.tap(
          find.byKey(const ValueKey('about_project_close_button')),
        );
        await pumpFrames(tester);

        // Scroll back to top so Language & Appearance tiles are below the header bar.
        await tester.drag(find.byType(Scrollable).first, const Offset(0, 600));
        await pumpFrames(tester, count: 2);

        // Toggle Arabic -> verifies Directionality flips to RTL.
        await tester.tap(find.text('العربية'));
        await pumpFrames(tester);
        final dirWidget = tester.widget<Directionality>(
          find.byType(Directionality).first,
        );
        expect(dirWidget.textDirection, TextDirection.rtl);

        // Toggle Night Shift theme -> brightness dark.
        const i18nAr = EvaTranslator(
          langCode: 'ar',
          cmsTranslations: <String, Map<String, String>>{},
        );
        await tester.tap(find.text(i18nAr.t('mode_night')).first);
        await pumpFrames(tester);
        final scaffoldCtx = tester.element(find.byType(Scaffold).first);
        expect(Theme.of(scaffoldCtx).brightness, Brightness.dark);
      },
    );

    test(
      'switching custom server origin wipes stored tokens and resets authenticated user',
      () async {
        final container = await createTestContainer(
          initialTokens: const AuthTokens(
            accessToken: 'access-student-1',
            refreshToken: 'refresh-student-1',
            expiresIn: 900,
          ),
        );
        addTearDown(container.dispose);

        await waitForAuthHydration(container);
        expect(container.read(authProvider).user?.email, 'student@eva.edu');

        container
            .read(appPreferencesProvider.notifier)
            .setCustomServerOrigin('https://other-canteen.example.com');
        await Future<void>.delayed(const Duration(milliseconds: 50));

        final remaining = await container.read(tokenStorageProvider).readTokens();
        expect(remaining, isNull);
        expect(container.read(authProvider).user, isNull);
      },
    );
  });
}
