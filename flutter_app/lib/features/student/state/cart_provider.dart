import 'dart:async';
import 'dart:convert';

import 'package:equatable/equatable.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../../../core/localization/eva_i18n.dart';
import '../../../core/models/domain_models.dart';
import '../../../core/network/api_error.dart';
import '../../../core/state/app_preferences_provider.dart';
import '../../../core/state/network_providers.dart';
import '../../../core/state/ui_notice_provider.dart';
import '../../auth/state/auth_provider.dart';
import '../../catalog/state/catalog_provider.dart';
import 'student_orders_provider.dart';
import 'student_wallet_provider.dart';

class CartState extends Equatable {
  const CartState({
    this.quantities = const <String, int>{},
    this.selectedPaymentMethod = PaymentMethod.cash,
    this.localPricing = OrderPricing.empty,
    this.serverQuote,
    this.isQuoting = false,
    this.isSubmitting = false,
    this.checkoutIdempotencyKey,
    this.quoteError,
  });

  final Map<String, int> quantities;
  final PaymentMethod selectedPaymentMethod;
  final OrderPricing localPricing;
  final OrderPricing? serverQuote;
  final bool isQuoting;
  final bool isSubmitting;
  final String? checkoutIdempotencyKey;
  final String? quoteError;

  OrderPricing get pricing => serverQuote ?? localPricing;

  int get totalItems => quantities.values.fold<int>(
    0,
    (int sum, int q) => sum + (q > 0 ? q : 0),
  );

  int get totalItemCount => totalItems;
  double get subtotal => pricing.subtotal;
  double get totalDiscount => pricing.discount;
  double get finalTotal => pricing.totalAmount;
  List<PricedBundleDiscount> get appliedDiscounts => pricing.appliedBundles;

  bool get isEmpty => totalItems <= 0;
  bool get isNotEmpty => totalItems > 0;

  int quantityOf(String productId) => quantities[productId] ?? 0;

  List<OrderLineInput> get orderLines {
    final entries = quantities.entries
        .where((MapEntry<String, int> e) => e.value > 0)
        .toList(growable: false);
    return entries
        .map(
          (MapEntry<String, int> e) =>
              OrderLineInput(productId: e.key, quantity: e.value),
        )
        .toList(growable: false);
  }

  CartState copyWith({
    Map<String, int>? quantities,
    PaymentMethod? selectedPaymentMethod,
    OrderPricing? localPricing,
    Object? serverQuote = _sentinel,
    bool? isQuoting,
    bool? isSubmitting,
    Object? checkoutIdempotencyKey = _sentinel,
    Object? quoteError = _sentinel,
  }) {
    return CartState(
      quantities: quantities ?? this.quantities,
      selectedPaymentMethod:
          selectedPaymentMethod ?? this.selectedPaymentMethod,
      localPricing: localPricing ?? this.localPricing,
      serverQuote: serverQuote == _sentinel
          ? this.serverQuote
          : serverQuote as OrderPricing?,
      isQuoting: isQuoting ?? this.isQuoting,
      isSubmitting: isSubmitting ?? this.isSubmitting,
      checkoutIdempotencyKey: checkoutIdempotencyKey == _sentinel
          ? this.checkoutIdempotencyKey
          : checkoutIdempotencyKey as String?,
      quoteError: quoteError == _sentinel
          ? this.quoteError
          : quoteError as String?,
    );
  }

  @override
  List<Object?> get props => <Object?>[
    quantities,
    selectedPaymentMethod,
    localPricing,
    serverQuote,
    isQuoting,
    isSubmitting,
    checkoutIdempotencyKey,
    quoteError,
  ];
}

class CartNotifier extends Notifier<CartState> {
  static const String _kCartKey = 'eva_saved_cart_v3';
  static const String _kLegacyCartKey = 'eva_saved_cart_v2';
  static const Uuid _uuid = Uuid();

  Timer? _quoteTimer;
  int _quoteEpoch = 0;
  PaymentMethod _lastSelectedMethod = PaymentMethod.cash;

  @override
  CartState build() {
    final prefs = ref.watch(sharedPrefsProvider);
    final hydrated = _readSavedCart(prefs.getString(_kCartKey)) ??
        _readSavedCart(prefs.getString(_kLegacyCartKey)) ??
        <String, int>{};
    if (prefs.containsKey(_kLegacyCartKey)) {
      unawaited(prefs.remove(_kLegacyCartKey));
      if (hydrated.isNotEmpty) {
        unawaited(prefs.setString(_kCartKey, jsonEncode(hydrated)));
      }
    }

    final catalog = ref.read(catalogProvider);
    final sanitized = catalog.isLoaded
        ? _sanitizeAgainstCatalog(hydrated, catalog.products)
        : hydrated;
    final initialPricing = calculateLocalPricing(
      cart: sanitized,
      products: catalog.products,
      bundles: catalog.bundles,
    );

    final isAuthenticated = ref.read(authProvider).isAuthenticated;
    final initialMethod = _pickInitialPaymentMethod(
      current: _lastSelectedMethod,
      isAuthenticated: isAuthenticated,
      enabled: catalog.settings.paymentMethods,
    );
    _lastSelectedMethod = initialMethod;

    ref.listen<bool>(
      authProvider.select((AuthState s) => s.isAuthenticated),
      (_, bool nextAuthed) {
        final nextEnabled = ref.read(catalogProvider).settings.paymentMethods;
        final validMethod = _pickInitialPaymentMethod(
          current: state.selectedPaymentMethod,
          isAuthenticated: nextAuthed,
          enabled: nextEnabled,
        );
        if (validMethod != state.selectedPaymentMethod) {
          _lastSelectedMethod = validMethod;
          state = state.copyWith(
            selectedPaymentMethod: validMethod,
            checkoutIdempotencyKey: null,
          );
        }
      },
    );

    ref.listen<CatalogState>(catalogProvider, (
      CatalogState? _,
      CatalogState next,
    ) {
      if (!next.isLoaded) {
        return;
      }
      final nextQuantities = _sanitizeAgainstCatalog(
        state.quantities,
        next.products,
      );
      final nextLocal = calculateLocalPricing(
        cart: nextQuantities,
        products: next.products,
        bundles: next.bundles,
      );
      final validMethod = _pickInitialPaymentMethod(
        current: state.selectedPaymentMethod,
        isAuthenticated: ref.read(authProvider).isAuthenticated,
        enabled: next.settings.paymentMethods,
      );
      _lastSelectedMethod = validMethod;

      final changedQty = !_mapsEqual(state.quantities, nextQuantities);
      if (changedQty) {
        _persistCart(nextQuantities);
      }
      state = state.copyWith(
        quantities: nextQuantities,
        selectedPaymentMethod: validMethod,
        localPricing: nextLocal,
        serverQuote: changedQty ? null : state.serverQuote,
        checkoutIdempotencyKey: changedQty
            ? null
            : state.checkoutIdempotencyKey,
      );
      if (nextQuantities.isNotEmpty && changedQty) {
        _scheduleQuote();
      }
    });

    ref.onDispose(() {
      _quoteTimer?.cancel();
      _quoteTimer = null;
    });

    if (sanitized.isNotEmpty && catalog.isLoaded) {
      unawaited(Future<void>.microtask(_fetchQuoteNow));
    }

    return CartState(
      quantities: sanitized,
      selectedPaymentMethod: initialMethod,
      localPricing: initialPricing,
    );
  }

  Map<String, int>? _readSavedCart(String? rawJson) {
    if (rawJson == null || rawJson.trim().isEmpty) {
      return null;
    }
    try {
      final decoded = asJsonMap(jsonDecode(rawJson));
      final result = <String, int>{};
      decoded.forEach((String k, Object? v) {
        final qty = asInt(v);
        if (qty > 0) {
          result[k] = qty;
        }
      });
      return result;
    } catch (_) {
      return null;
    }
  }

  void _persistCart(Map<String, int> cart) {
    final prefs = ref.read(sharedPrefsProvider);
    if (cart.isEmpty) {
      unawaited(prefs.remove(_kCartKey));
    } else {
      unawaited(prefs.setString(_kCartKey, jsonEncode(cart)));
    }
  }

  Map<String, int> _sanitizeAgainstCatalog(
    Map<String, int> raw,
    List<ProductItem> products,
  ) {
    if (raw.isEmpty) {
      return const <String, int>{};
    }
    final byId = <String, ProductItem>{
      for (final ProductItem p in products) p.id: p,
    };
    final result = <String, int>{};
    raw.forEach((String productId, int qty) {
      if (qty <= 0) {
        return;
      }
      final product = byId[productId];
      if (product == null || product.isArchived) {
        return;
      }
      if (product.isUnlimited) {
        result[productId] = qty.clamp(1, 100);
      } else if (product.quantity > 0) {
        result[productId] = qty.clamp(1, product.quantity);
      }
    });
    return result;
  }

  PaymentMethod _pickInitialPaymentMethod({
    required PaymentMethod current,
    required bool isAuthenticated,
    required PaymentMethodsConfig enabled,
  }) {
    if (enabled.isEnabled(current) &&
        (current != PaymentMethod.wallet || isAuthenticated)) {
      return current;
    }
    if (enabled.cash) {
      return PaymentMethod.cash;
    }
    if (enabled.card) {
      return PaymentMethod.card;
    }
    if (isAuthenticated && enabled.wallet) {
      return PaymentMethod.wallet;
    }
    return PaymentMethod.cash;
  }

  void selectPaymentMethod(PaymentMethod method) {
    if (state.selectedPaymentMethod == method) {
      return;
    }
    state = state.copyWith(
      selectedPaymentMethod: method,
      checkoutIdempotencyKey: null,
    );
  }

  void increment(ProductItem product) {
    addItem(product.id);
  }

  void decrement(String productId) {
    decrementItem(productId);
  }

  void clear() {
    clearCart();
  }

  void addItem(String productId, {int delta = 1}) {
    final current = state.quantities[productId] ?? 0;
    setQuantity(productId, current + delta);
  }

  void decrementItem(String productId) {
    final current = state.quantities[productId] ?? 0;
    setQuantity(productId, current - 1);
  }

  void removeItem(String productId) {
    setQuantity(productId, 0);
  }

  void setQuantity(String productId, int requestedQty) {
    final catalog = ref.read(catalogProvider);
    final product = catalog.productById(productId);
    final nextQuantities = Map<String, int>.from(state.quantities);

    if (requestedQty <= 0) {
      nextQuantities.remove(productId);
    } else if (product != null) {
      if (product.isArchived ||
          (!product.isUnlimited && product.quantity <= 0)) {
        nextQuantities.remove(productId);
      } else if (product.isUnlimited) {
        nextQuantities[productId] = requestedQty.clamp(1, 100);
      } else {
        nextQuantities[productId] = requestedQty.clamp(1, product.quantity);
      }
    } else {
      nextQuantities[productId] = requestedQty.clamp(1, 100);
    }

    _applyQuantitiesChange(nextQuantities);
  }

  bool addBundleOrCombo(
    BundleItem bundle, [
    Map<String, ProductItem>? productsById,
  ]) {
    final nextQuantities = Map<String, int>.from(state.quantities);
    final catalog = ref.read(catalogProvider);
    var addedAny = false;

    if (bundle.items.isNotEmpty) {
      for (final req in bundle.items) {
        final product =
            productsById?[req.productId] ?? catalog.productById(req.productId);
        if (product == null || !product.isAvailable) {
          continue;
        }
        final before = nextQuantities[product.id] ?? 0;
        final target = before + req.requiredQuantity;
        final capped = product.isUnlimited
            ? target.clamp(1, 100)
            : target.clamp(1, product.quantity);
        if (capped > before) {
          addedAny = true;
        }
        nextQuantities[product.id] = capped;
      }
    } else {
      for (final productId in bundle.itemIds) {
        final product =
            productsById?[productId] ?? catalog.productById(productId);
        if (product == null || !product.isAvailable) {
          continue;
        }
        final before = nextQuantities[product.id] ?? 0;
        final target = before + 1;
        final capped = product.isUnlimited
            ? target.clamp(1, 100)
            : target.clamp(1, product.quantity);
        if (capped > before) {
          addedAny = true;
        }
        nextQuantities[product.id] = capped;
      }
    }

    if (addedAny) {
      _applyQuantitiesChange(nextQuantities);
    }
    return addedAny;
  }

  int reorderAvailableItems(
    OrderModel order, [
    Map<String, ProductItem>? productsById,
  ]) {
    final nextQuantities = Map<String, int>.from(state.quantities);
    final catalog = ref.read(catalogProvider);
    var addedUnits = 0;

    for (final item in order.regularItems) {
      final productId = item.productId;
      if (productId == null) {
        continue;
      }
      final product =
          productsById?[productId] ?? catalog.productById(productId);
      if (product == null || !product.isAvailable) {
        continue;
      }
      final before = nextQuantities[product.id] ?? 0;
      final desired = before + item.quantity;
      final capped = product.isUnlimited
          ? desired.clamp(1, 100)
          : desired.clamp(1, product.quantity);
      if (capped > before) {
        addedUnits += capped - before;
      }
      nextQuantities[product.id] = capped;
    }

    if (addedUnits > 0) {
      _applyQuantitiesChange(nextQuantities);
    }
    return addedUnits;
  }

  void clearCart() {
    _applyQuantitiesChange(const <String, int>{});
  }

  void _applyQuantitiesChange(Map<String, int> nextQuantities) {
    final catalog = ref.read(catalogProvider);
    final nextLocal = calculateLocalPricing(
      cart: nextQuantities,
      products: catalog.products,
      bundles: catalog.bundles,
    );
    _persistCart(nextQuantities);

    if (nextQuantities.isEmpty) {
      _quoteTimer?.cancel();
      _quoteEpoch += 1;
      state = state.copyWith(
        quantities: const <String, int>{},
        localPricing: OrderPricing.empty,
        serverQuote: null,
        isQuoting: false,
        checkoutIdempotencyKey: null,
        quoteError: null,
      );
      return;
    }

    state = state.copyWith(
      quantities: Map<String, int>.unmodifiable(nextQuantities),
      localPricing: nextLocal,
      serverQuote: null,
      checkoutIdempotencyKey: null,
      quoteError: null,
    );
    _scheduleQuote();
  }

  void _scheduleQuote() {
    _quoteTimer?.cancel();
    _quoteTimer = Timer(const Duration(milliseconds: 220), () {
      unawaited(_fetchQuoteNow());
    });
  }

  Future<void> _fetchQuoteNow() async {
    final lines = state.orderLines;
    if (!ref.mounted || lines.isEmpty) {
      return;
    }
    final epoch = ++_quoteEpoch;
    state = state.copyWith(isQuoting: true, quoteError: null);

    try {
      final quote = await ref.read(apiClientProvider).quoteOrder(lines);
      if (!ref.mounted || epoch != _quoteEpoch) {
        return;
      }
      state = state.copyWith(
        serverQuote: quote,
        isQuoting: false,
        quoteError: null,
      );
    } on ApiException catch (err) {
      if (!ref.mounted || epoch != _quoteEpoch) {
        return;
      }
      state = state.copyWith(
        isQuoting: false,
        quoteError: _localizeError(err),
      );
    } catch (_) {
      if (ref.mounted && epoch == _quoteEpoch) {
        state = state.copyWith(isQuoting: false);
      }
    }
  }

  Future<CreateOrderResult> placeOrder({PaymentMethod? paymentMethod}) async {
    final method = paymentMethod ?? state.selectedPaymentMethod;
    if (method != state.selectedPaymentMethod) {
      state = state.copyWith(
        selectedPaymentMethod: method,
        checkoutIdempotencyKey: null,
      );
    }

    final lines = state.orderLines;
    if (lines.isEmpty) {
      throw const ApiException(
        statusCode: 422,
        code: 'EMPTY_CART',
        message: 'Cart is empty.',
      );
    }

    final idempotencyKey = state.checkoutIdempotencyKey ?? _uuid.v4();
    state = state.copyWith(
      isSubmitting: true,
      checkoutIdempotencyKey: idempotencyKey,
      quoteError: null,
    );

    try {
      final res = await ref
          .read(apiClientProvider)
          .createOrder(
            items: lines,
            paymentMethod: method,
            idempotencyKey: idempotencyKey,
          );
      if (!ref.mounted) {
        return res;
      }

      if (res.walletBalanceMinor != null) {
        ref
            .read(authProvider.notifier)
            .applyWalletBalanceMinor(res.walletBalanceMinor!);
      }
      if (method == PaymentMethod.wallet &&
          ref.read(authProvider).user != null) {
        unawaited(ref.read(studentWalletProvider.notifier).loadInitial());
      }

      ref.read(studentOrdersProvider.notifier).recordPlacedOrder(res.order);
      unawaited(ref.read(catalogProvider.notifier).refreshBootstrap());

      _quoteTimer?.cancel();
      _quoteEpoch += 1;
      _persistCart(const <String, int>{});
      state = CartState(
        quantities: const <String, int>{},
        selectedPaymentMethod: method,
        localPricing: OrderPricing.empty,
      );
      return res;
    } on ApiException catch (err) {
      if (ref.mounted) {
        final keepIdempotency =
            err.statusCode == 0 ||
            err.statusCode >= 500 ||
            err.code == 'IDEMPOTENCY_IN_PROGRESS';
        final msg = _localizeError(err);
        state = state.copyWith(
          isSubmitting: false,
          checkoutIdempotencyKey: keepIdempotency ? idempotencyKey : null,
          quoteError: msg,
        );
        ref.read(uiNoticeProvider.notifier).show(msg, isError: true);
      }
      rethrow;
    } catch (err) {
      if (ref.mounted) {
        state = state.copyWith(isSubmitting: false, quoteError: err.toString());
        ref.read(uiNoticeProvider.notifier).show(err.toString(), isError: true);
      }
      rethrow;
    }
  }

  Future<OrderModel?> submitOrder({String paymentMethod = 'cash'}) async {
    try {
      final res = await placeOrder(
        paymentMethod: PaymentMethod.fromJson(paymentMethod),
      );
      return res.order;
    } catch (_) {
      return null;
    }
  }

  String _localizeError(ApiException err) {
    final lang = ref.read(appPreferencesProvider).locale.languageCode;
    final translations = ref.read(catalogProvider).translations;
    final cms = translations.map(
      (String k, TranslationPair v) =>
          MapEntry<String, Map<String, String>>(k, <String, String>{
            'en': v.en,
            'ar': v.ar,
          }),
    );
    return localizeApiError(
      err,
      EvaTranslator(langCode: lang, cmsTranslations: cms),
    );
  }
}

bool _mapsEqual(Map<String, int> a, Map<String, int> b) {
  if (a.length != b.length) {
    return false;
  }
  for (final entry in a.entries) {
    if (b[entry.key] != entry.value) {
      return false;
    }
  }
  return true;
}

final cartProvider = NotifierProvider<CartNotifier, CartState>(
  CartNotifier.new,
);

const Object _sentinel = Object();
