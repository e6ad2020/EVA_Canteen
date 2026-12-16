import 'dart:async';
import 'dart:convert';

import 'package:equatable/equatable.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/localization/eva_i18n.dart';
import '../../../core/models/domain_models.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/eva_realtime_client.dart';
import '../../../core/state/app_preferences_provider.dart';
import '../../../core/state/network_providers.dart';
import '../../../core/state/ui_notice_provider.dart';

class CatalogState extends Equatable {
  const CatalogState({
    required this.categories,
    required this.products,
    required this.bundles,
    required this.translations,
    required this.settings,
    this.etag,
    this.isLoaded = false,
    this.isRefreshing = false,
    this.isMutating = false,
    this.error,
  });

  static const CatalogState initial = CatalogState(
    categories: <CategoryItem>[],
    products: <ProductItem>[],
    bundles: <BundleItem>[],
    translations: <String, TranslationPair>{},
    settings: CanteenSettings.defaults,
  );

  final List<CategoryItem> categories;
  final List<ProductItem> products;
  final List<BundleItem> bundles;
  final Map<String, TranslationPair> translations;
  final CanteenSettings settings;
  final String? etag;
  final bool isLoaded;
  final bool isRefreshing;
  final bool isMutating;
  final String? error;

  List<CategoryItem> get activeCategories {
    final list = categories
        .where((CategoryItem c) => !c.isArchive)
        .toList(growable: false);
    list.sort(
      (CategoryItem a, CategoryItem b) =>
          a.displayOrder.compareTo(b.displayOrder),
    );
    return list;
  }

  CategoryItem? get archiveCategory {
    for (final category in categories) {
      if (category.isArchive) {
        return category;
      }
    }
    return null;
  }

  List<ProductItem> get archivedProducts {
    final list = products
        .where((ProductItem p) => p.isArchived)
        .toList(growable: false);
    list.sort(_compareProducts);
    return list;
  }

  List<ProductItem> productsForCategory(String categoryId) {
    final list = products
        .where((ProductItem p) => !p.isArchived && p.categoryId == categoryId)
        .toList(growable: false);
    list.sort(_compareProducts);
    return list;
  }

  List<BundleItem> get activeDiscountBundles {
    final list = bundles
        .where(
          (BundleItem b) =>
              b.isActive && !b.isSuggestion && b.discountPercent > 0,
        )
        .toList(growable: false);
    list.sort(
      (BundleItem a, BundleItem b) => a.displayOrder.compareTo(b.displayOrder),
    );
    return list;
  }

  List<BundleItem> get suggestionBundles {
    final list = bundles
        .where((BundleItem b) => b.isActive && b.isSuggestion)
        .toList(growable: false);
    list.sort(
      (BundleItem a, BundleItem b) => a.displayOrder.compareTo(b.displayOrder),
    );
    return list;
  }

  Map<String, ProductItem> get productsById => <String, ProductItem>{
    for (final ProductItem p in products) p.id: p,
  };

  List<ProductItem> orderedProductsForCategory(String? categoryId) {
    if (categoryId != null && categoryId.isNotEmpty) {
      return productsForCategory(categoryId);
    }
    final activeCatOrder = <String, int>{
      for (final CategoryItem c in activeCategories) c.id: c.displayOrder,
    };
    final visible = products
        .where((ProductItem p) => !p.isArchived)
        .toList(growable: false);
    visible.sort((ProductItem a, ProductItem b) {
      final catA = activeCatOrder[a.categoryId ?? ''] ?? 999999;
      final catB = activeCatOrder[b.categoryId ?? ''] ?? 999999;
      if (catA != catB) {
        return catA.compareTo(catB);
      }
      return _compareProducts(a, b);
    });
    return visible;
  }

  ProductItem? productById(String id) {
    for (final product in products) {
      if (product.id == id) {
        return product;
      }
    }
    return null;
  }

  CategoryItem? categoryById(String id) {
    for (final category in categories) {
      if (category.id == id) {
        return category;
      }
    }
    return null;
  }

  BundleItem? bundleById(String id) {
    for (final bundle in bundles) {
      if (bundle.id == id) {
        return bundle;
      }
    }
    return null;
  }

  CatalogState copyWith({
    List<CategoryItem>? categories,
    List<ProductItem>? products,
    List<BundleItem>? bundles,
    Map<String, TranslationPair>? translations,
    CanteenSettings? settings,
    Object? etag = _sentinel,
    bool? isLoaded,
    bool? isRefreshing,
    bool? isMutating,
    Object? error = _sentinel,
  }) {
    return CatalogState(
      categories: categories ?? this.categories,
      products: products ?? this.products,
      bundles: bundles ?? this.bundles,
      translations: translations ?? this.translations,
      settings: settings ?? this.settings,
      etag: etag == _sentinel ? this.etag : etag as String?,
      isLoaded: isLoaded ?? this.isLoaded,
      isRefreshing: isRefreshing ?? this.isRefreshing,
      isMutating: isMutating ?? this.isMutating,
      error: error == _sentinel ? this.error : error as String?,
    );
  }

  @override
  List<Object?> get props => <Object?>[
    categories,
    products,
    bundles,
    translations,
    settings,
    etag,
    isLoaded,
    isRefreshing,
    isMutating,
    error,
  ];
}

int _compareProducts(ProductItem a, ProductItem b) {
  final orderDiff = a.displayOrder.compareTo(b.displayOrder);
  if (orderDiff != 0) {
    return orderDiff;
  }
  return a.slug.compareTo(b.slug);
}

class CatalogNotifier extends Notifier<CatalogState> {
  static const String _kBootstrapCacheKey = 'eva_cache_bootstrap_v3';
  static const List<String> _kLegacyCacheKeys = <String>[
    'eva_cache_products_v2',
    'eva_cache_categories_v2',
    'eva_cache_bundles_v2',
    'eva_cache_translations_v2',
  ];

  StreamSubscription<RealtimeEnvelope>? _wsSub;
  StreamSubscription<void>? _reconnectSub;
  Timer? _versionDebounceTimer;
  Future<void>? _inFlightRefresh;
  int _fetchEpoch = 0;

  @override
  CatalogState build() {
    final prefs = ref.watch(sharedPrefsProvider);
    for (final legacyKey in _kLegacyCacheKeys) {
      if (prefs.containsKey(legacyKey)) {
        unawaited(prefs.remove(legacyKey));
      }
    }

    final initial = _hydrateFromCache(prefs.getString(_kBootstrapCacheKey));

    final realtime = ref.watch(realtimeClientProvider);
    unawaited(_wsSub?.cancel());
    _wsSub = realtime.events.listen((RealtimeEnvelope envelope) {
      if (!ref.mounted) {
        return;
      }
      _handleRealtimeEvent(envelope);
    });

    unawaited(_reconnectSub?.cancel());
    _reconnectSub = realtime.reconnectedStream.listen((_) {
      if (!ref.mounted) {
        return;
      }
      unawaited(refreshBootstrap());
    });

    ref.onDispose(() {
      _versionDebounceTimer?.cancel();
      _versionDebounceTimer = null;
      unawaited(_wsSub?.cancel());
      _wsSub = null;
      unawaited(_reconnectSub?.cancel());
      _reconnectSub = null;
    });

    unawaited(Future<void>.microtask(() => refreshBootstrap()));
    return initial;
  }

  CatalogState _hydrateFromCache(String? rawJson) {
    if (rawJson == null || rawJson.trim().isEmpty) {
      return CatalogState.initial;
    }
    try {
      final decoded = asJsonMap(jsonDecode(rawJson));
      final bootstrapMap = decoded.containsKey('bootstrap')
          ? asJsonMap(decoded['bootstrap'])
          : decoded;
      final data = BootstrapData.fromJson(bootstrapMap);
      final cachedEtag = asNullableString(decoded['etag']);
      return CatalogState(
        categories: data.categories,
        products: data.products,
        bundles: data.bundles,
        translations: data.translations,
        settings: data.settings,
        etag: cachedEtag,
        isLoaded: true,
      );
    } catch (_) {
      return CatalogState.initial;
    }
  }

  void _persistCache(BootstrapData data, String? etag) {
    if (!ref.mounted) {
      return;
    }
    final prefs = ref.read(sharedPrefsProvider);
    final payload = <String, Object?>{
      'etag': etag,
      'bootstrap': data.toJson(),
    };
    unawaited(prefs.setString(_kBootstrapCacheKey, jsonEncode(payload)));
  }

  Future<void> refreshBootstrap({
    bool force = false,
    bool clearEtag = false,
  }) {
    if (!force && !clearEtag && _inFlightRefresh != null) {
      return _inFlightRefresh!;
    }
    final future = _performRefreshBootstrap(
      force: force,
      clearEtag: clearEtag,
    );
    _inFlightRefresh = future;
    return future.whenComplete(() {
      if (identical(_inFlightRefresh, future)) {
        _inFlightRefresh = null;
      }
    });
  }

  Future<void> _performRefreshBootstrap({
    required bool force,
    required bool clearEtag,
  }) async {
    if (!ref.mounted) {
      return;
    }
    final epoch = ++_fetchEpoch;
    final requestEtag = (force || clearEtag) ? null : state.etag;

    if (clearEtag) {
      state = state.copyWith(etag: null, isRefreshing: true, error: null);
    } else {
      state = state.copyWith(isRefreshing: true, error: null);
    }

    try {
      final api = ref.read(apiClientProvider);
      final res = await api.getBootstrap(ifNoneMatch: requestEtag);
      if (!ref.mounted || epoch != _fetchEpoch) {
        return;
      }

      if (res.notModified) {
        state = state.copyWith(
          etag: res.etag ?? state.etag,
          isLoaded: true,
          isRefreshing: false,
          error: null,
        );
        return;
      }

      final data = res.data;
      if (data == null) {
        state = state.copyWith(isRefreshing: false);
        return;
      }

      state = state.copyWith(
        categories: data.categories,
        products: data.products,
        bundles: data.bundles,
        translations: data.translations,
        settings: data.settings,
        etag: res.etag,
        isLoaded: true,
        isRefreshing: false,
        error: null,
      );
      _persistCache(data, res.etag);
    } on ApiException catch (err) {
      if (!ref.mounted || epoch != _fetchEpoch) {
        return;
      }
      state = state.copyWith(isRefreshing: false, error: _localizeError(err));
    } catch (err) {
      if (!ref.mounted || epoch != _fetchEpoch) {
        return;
      }
      state = state.copyWith(isRefreshing: false, error: err.toString());
    }
  }

  void _handleRealtimeEvent(RealtimeEnvelope envelope) {
    if (!ref.mounted) {
      return;
    }
    switch (envelope.event) {
      case 'product.stock_changed':
        final productId = asString(envelope.data['productId']);
        if (productId.isEmpty) {
          return;
        }
        final nextQty = asInt(envelope.data['quantity']);
        final nextUnlimited = asBool(envelope.data['isUnlimited']);
        var changed = false;
        final updatedProducts = state.products
            .map((ProductItem item) {
              if (item.id != productId) {
                return item;
              }
              changed = true;
              return item.copyWith(
                quantity: nextQty,
                isUnlimited: nextUnlimited,
              );
            })
            .toList(growable: false);
        if (changed) {
          state = state.copyWith(products: updatedProducts);
        }
      case 'canteen.status_changed':
        final canteenOpen = asBool(envelope.data['canteenOpen'], true);
        state = state.copyWith(
          settings: state.settings.copyWith(canteenOpen: canteenOpen),
        );
      case 'payment_methods.changed':
        final methods = PaymentMethodsConfig.fromJson(
          asJsonMap(envelope.data['paymentMethods']),
        );
        state = state.copyWith(
          settings: state.settings.copyWith(paymentMethods: methods),
        );
      case 'catalog.version_changed':
        _versionDebounceTimer?.cancel();
        _versionDebounceTimer = Timer(const Duration(milliseconds: 120), () {
          if (!ref.mounted) {
            return;
          }
          unawaited(refreshBootstrap(force: true));
        });
      default:
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Admin Catalog & Settings Mutations
  // -------------------------------------------------------------------------

  Future<T> _runMutation<T>(Future<T> Function() action) async {
    state = state.copyWith(isMutating: true, error: null);
    try {
      final result = await action();
      if (ref.mounted) {
        state = state.copyWith(isMutating: false);
      }
      return result;
    } on ApiException catch (err) {
      if (ref.mounted) {
        final msg = _localizeError(err);
        state = state.copyWith(isMutating: false, error: msg);
        ref.read(uiNoticeProvider.notifier).show(msg, isError: true);
      }
      rethrow;
    } catch (err) {
      if (ref.mounted) {
        state = state.copyWith(isMutating: false, error: err.toString());
        ref.read(uiNoticeProvider.notifier).show(err.toString(), isError: true);
      }
      rethrow;
    }
  }

  Future<CanteenSettings> toggleCanteenOpen() {
    return updateSettings(canteenOpen: !state.settings.canteenOpen);
  }

  Future<CanteenSettings> updateSettings({
    bool? canteenOpen,
    PaymentMethodsConfig? paymentMethods,
    String? currencySymbol,
    String? currencySymbolAr,
  }) async {
    return _runMutation(() async {
      final updated = await ref
          .read(apiClientProvider)
          .updateSettings(
            canteenOpen: canteenOpen,
            paymentMethods: paymentMethods,
            currencySymbol: currencySymbol,
            currencySymbolAr: currencySymbolAr,
          );
      if (ref.mounted) {
        state = state.copyWith(settings: updated);
      }
      return updated;
    });
  }

  Future<CategoryItem> createCategory({
    required String slug,
    required String nameKey,
    int displayOrder = 0,
    bool isArchive = false,
    String? nameEn,
    String? nameAr,
  }) {
    return _runMutation(() async {
      final created = await ref
          .read(apiClientProvider)
          .createCategory(
            slug: slug,
            nameKey: nameKey,
            displayOrder: displayOrder,
            isArchive: isArchive,
            nameEn: nameEn,
            nameAr: nameAr,
          );
      await refreshBootstrap(force: true);
      return created;
    });
  }

  Future<CategoryItem> updateCategory({
    required String id,
    String? nameKey,
    int? displayOrder,
    bool? isArchive,
    String? nameEn,
    String? nameAr,
  }) {
    return _runMutation(() async {
      final updated = await ref
          .read(apiClientProvider)
          .updateCategory(
            id: id,
            nameKey: nameKey,
            displayOrder: displayOrder,
            isArchive: isArchive,
            nameEn: nameEn,
            nameAr: nameAr,
          );
      await refreshBootstrap(force: true);
      return updated;
    });
  }

  Future<void> deleteCategory(String id) {
    return _runMutation(() async {
      await ref.read(apiClientProvider).deleteCategory(id);
      await refreshBootstrap(force: true);
    });
  }

  Future<void> reorderCategories(List<String> categoryIds) async {
    final previous = state.categories;
    final byId = <String, CategoryItem>{
      for (final category in previous) category.id: category,
    };
    final optimistic = <CategoryItem>[];
    for (var i = 0; i < categoryIds.length; i++) {
      final cat = byId.remove(categoryIds[i]);
      if (cat != null) {
        optimistic.add(cat.copyWith(displayOrder: i));
      }
    }
    optimistic.addAll(byId.values);
    state = state.copyWith(categories: optimistic);

    try {
      await _runMutation(() async {
        final serverList = await ref
            .read(apiClientProvider)
            .reorderCategories(categoryIds);
        if (ref.mounted) {
          state = state.copyWith(categories: serverList);
        }
      });
    } catch (_) {
      if (ref.mounted) {
        state = state.copyWith(categories: previous);
      }
      rethrow;
    }
  }

  Future<void> reorderProductsInCategory(
    String categoryId,
    List<String> orderedProductIds,
  ) {
    return _runMutation(() async {
      final currentById = state.productsById;
      final api = ref.read(apiClientProvider);
      for (var i = 0; i < orderedProductIds.length; i++) {
        final prodId = orderedProductIds[i];
        final existing = currentById[prodId];
        if (existing != null &&
            existing.categoryId == categoryId &&
            existing.displayOrder == i) {
          continue;
        }
        await api.updateProduct(id: prodId, displayOrder: i);
      }
      await refreshBootstrap(force: true);
    });
  }

  Future<ProductItem> createProduct({
    required String slug,
    String? categoryId,
    required String nameKey,
    required String descriptionKey,
    required int priceMinor,
    int quantity = 0,
    bool isUnlimited = false,
    int displayOrder = 0,
    String imageUrl = '',
    bool isArchived = false,
    String? nameEn,
    String? nameAr,
    String? descriptionEn,
    String? descriptionAr,
  }) {
    return _runMutation(() async {
      final created = await ref
          .read(apiClientProvider)
          .createProduct(
            slug: slug,
            categoryId: categoryId,
            nameKey: nameKey,
            descriptionKey: descriptionKey,
            priceMinor: priceMinor,
            quantity: quantity,
            isUnlimited: isUnlimited,
            displayOrder: displayOrder,
            imageUrl: imageUrl,
            isArchived: isArchived,
            nameEn: nameEn,
            nameAr: nameAr,
            descriptionEn: descriptionEn,
            descriptionAr: descriptionAr,
          );
      await refreshBootstrap(force: true);
      return created;
    });
  }

  Future<ProductItem> updateProduct({
    required String id,
    String? categoryId,
    bool clearCategoryId = false,
    String? nameKey,
    String? descriptionKey,
    int? priceMinor,
    int? quantity,
    bool? isUnlimited,
    int? displayOrder,
    String? imageUrl,
    bool? isArchived,
    String? nameEn,
    String? nameAr,
    String? descriptionEn,
    String? descriptionAr,
  }) {
    return _runMutation(() async {
      final updated = await ref
          .read(apiClientProvider)
          .updateProduct(
            id: id,
            categoryId: categoryId,
            clearCategoryId: clearCategoryId,
            nameKey: nameKey,
            descriptionKey: descriptionKey,
            priceMinor: priceMinor,
            quantity: quantity,
            isUnlimited: isUnlimited,
            displayOrder: displayOrder,
            imageUrl: imageUrl,
            isArchived: isArchived,
            nameEn: nameEn,
            nameAr: nameAr,
            descriptionEn: descriptionEn,
            descriptionAr: descriptionAr,
          );
      await refreshBootstrap(force: true);
      return updated;
    });
  }

  Future<void> deleteProduct(String id) {
    return _runMutation(() async {
      await ref.read(apiClientProvider).deleteProduct(id);
      await refreshBootstrap(force: true);
    });
  }

  Future<UploadedMediaResult> uploadProductImage({
    required List<int> bytes,
    required String filename,
    String mimeType = 'image/jpeg',
  }) {
    return _runMutation(() {
      return ref
          .read(apiClientProvider)
          .uploadProductImage(
            bytes: bytes,
            filename: filename,
            mimeType: mimeType,
          );
    });
  }

  Future<BundleItem> createBundle({
    required String slug,
    required String nameKey,
    required String descriptionKey,
    int discountPercent = 0,
    bool isSuggestion = false,
    bool isActive = true,
    int displayOrder = 0,
    required List<Map<String, Object?>> items,
    String? nameEn,
    String? nameAr,
    String? descriptionEn,
    String? descriptionAr,
  }) {
    return _runMutation(() async {
      final created = await ref
          .read(apiClientProvider)
          .createBundle(
            slug: slug,
            nameKey: nameKey,
            descriptionKey: descriptionKey,
            discountPercent: discountPercent,
            isSuggestion: isSuggestion,
            isActive: isActive,
            displayOrder: displayOrder,
            items: items,
            nameEn: nameEn,
            nameAr: nameAr,
            descriptionEn: descriptionEn,
            descriptionAr: descriptionAr,
          );
      await refreshBootstrap(force: true);
      return created;
    });
  }

  Future<BundleItem> updateBundle({
    required String id,
    String? nameKey,
    String? descriptionKey,
    int? discountPercent,
    bool? isSuggestion,
    bool? isActive,
    int? displayOrder,
    List<Map<String, Object?>>? items,
    String? nameEn,
    String? nameAr,
    String? descriptionEn,
    String? descriptionAr,
  }) {
    return _runMutation(() async {
      final updated = await ref
          .read(apiClientProvider)
          .updateBundle(
            id: id,
            nameKey: nameKey,
            descriptionKey: descriptionKey,
            discountPercent: discountPercent,
            isSuggestion: isSuggestion,
            isActive: isActive,
            displayOrder: displayOrder,
            items: items,
            nameEn: nameEn,
            nameAr: nameAr,
            descriptionEn: descriptionEn,
            descriptionAr: descriptionAr,
          );
      await refreshBootstrap(force: true);
      return updated;
    });
  }

  Future<void> deleteBundle(String id) {
    return _runMutation(() async {
      await ref.read(apiClientProvider).deleteBundle(id);
      await refreshBootstrap(force: true);
    });
  }

  Future<Map<String, Object?>> exportConfig() {
    return _runMutation(() => ref.read(apiClientProvider).exportConfig());
  }

  Future<ConfigImportResult> importConfig({
    required Map<String, Object?> payload,
    required bool dryRun,
  }) {
    return _runMutation(() async {
      final result = await ref
          .read(apiClientProvider)
          .importConfig(payload: payload, dryRun: dryRun);
      if (!dryRun && result.applied) {
        await refreshBootstrap(force: true);
      }
      return result;
    });
  }

  String _localizeError(ApiException error) {
    final lang = ref.read(appPreferencesProvider).locale.languageCode;
    final cms = state.translations.map(
      (String k, TranslationPair v) =>
          MapEntry<String, Map<String, String>>(k, <String, String>{
            'en': v.en,
            'ar': v.ar,
          }),
    );
    return localizeApiError(
      error,
      EvaTranslator(langCode: lang, cmsTranslations: cms),
    );
  }
}

final catalogProvider = NotifierProvider<CatalogNotifier, CatalogState>(
  CatalogNotifier.new,
);

const Object _sentinel = Object();
