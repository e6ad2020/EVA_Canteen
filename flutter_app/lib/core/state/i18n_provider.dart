import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../features/catalog/state/catalog_provider.dart';
import '../localization/eva_i18n.dart';
import '../models/domain_models.dart';
import 'app_preferences_provider.dart';

final i18nProvider = Provider<EvaTranslator>((Ref ref) {
  final lang = ref.watch(
    appPreferencesProvider.select(
      (AppPreferencesState s) => s.locale.languageCode,
    ),
  );
  final translations = ref.watch(
    catalogProvider.select((CatalogState s) => s.translations),
  );
  final settings = ref.watch(
    catalogProvider.select((CatalogState s) => s.settings),
  );
  final cms = translations.map(
    (String key, TranslationPair pair) =>
        MapEntry<String, Map<String, String>>(key, <String, String>{
          'en': pair.en,
          'ar': pair.ar,
        }),
  );
  cms['currency_symbol'] = <String, String>{
    'en': settings.currencySymbol,
    'ar': settings.currencySymbolAr,
  };
  return EvaTranslator(langCode: lang, cmsTranslations: cms);
});
