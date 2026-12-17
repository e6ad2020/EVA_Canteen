import 'package:equatable/equatable.dart';

import '../storage/token_storage.dart';

// ---------------------------------------------------------------------------
// Strict JSON coercion & money helpers (strict-casts / strict-inference safe)
// ---------------------------------------------------------------------------

Map<String, Object?> asJsonMap(Object? value) {
  if (value is Map<String, Object?>) {
    return value;
  }
  if (value is Map<Object?, Object?>) {
    final result = <String, Object?>{};
    value.forEach((Object? key, Object? entryValue) {
      if (key != null) {
        result[key.toString()] = entryValue;
      }
    });
    return result;
  }
  return const <String, Object?>{};
}

List<Object?> asJsonList(Object? value) {
  if (value is List<Object?>) {
    return value;
  }
  if (value is List<dynamic>) {
    return value.cast<Object?>();
  }
  return const <Object?>[];
}

String asString(Object? value, [String fallback = '']) {
  if (value == null) {
    return fallback;
  }
  if (value is String) {
    return value;
  }
  return value.toString();
}

String? asNullableString(Object? value) {
  if (value == null) {
    return null;
  }
  if (value is String) {
    return value;
  }
  return value.toString();
}

int asInt(Object? value, [int fallback = 0]) {
  if (value is int) {
    return value;
  }
  if (value is num) {
    return value.round();
  }
  if (value is String) {
    return int.tryParse(value.trim()) ??
        double.tryParse(value.trim())?.round() ??
        fallback;
  }
  return fallback;
}

int? asNullableInt(Object? value) {
  if (value == null) {
    return null;
  }
  if (value is int) {
    return value;
  }
  if (value is num) {
    return value.round();
  }
  if (value is String) {
    return int.tryParse(value.trim()) ??
        double.tryParse(value.trim())?.round();
  }
  return null;
}

double asDouble(Object? value, [double fallback = 0.0]) {
  if (value is double) {
    return value;
  }
  if (value is num) {
    return value.toDouble();
  }
  if (value is String) {
    return double.tryParse(value.trim()) ?? fallback;
  }
  return fallback;
}

double? asNullableDouble(Object? value) {
  if (value == null) {
    return null;
  }
  if (value is double) {
    return value;
  }
  if (value is num) {
    return value.toDouble();
  }
  if (value is String) {
    return double.tryParse(value.trim());
  }
  return null;
}

bool asBool(Object? value, [bool fallback = false]) {
  if (value is bool) {
    return value;
  }
  if (value is num) {
    return value != 0;
  }
  if (value is String) {
    final normalized = value.trim().toLowerCase();
    if (normalized == 'true' || normalized == '1') {
      return true;
    }
    if (normalized == 'false' || normalized == '0') {
      return false;
    }
  }
  return fallback;
}

List<String> asStringList(Object? value) {
  return asJsonList(value)
      .map((Object? e) => asString(e))
      .where((String s) => s.isNotEmpty)
      .toList(growable: false);
}

DateTime? asNullableDateTime(Object? value) {
  final raw = asNullableString(value);
  if (raw == null || raw.isEmpty) {
    return null;
  }
  return DateTime.tryParse(raw);
}

int toMinorUnits(double majorAmount) {
  if (!majorAmount.isFinite) {
    return 0;
  }
  return (majorAmount * 100.0).round();
}

double fromMinorUnits(int minorUnits) {
  return double.parse((minorUnits / 100.0).toStringAsFixed(2));
}

int calculatePercentageDiscountMinor(int baseMinor, int discountPercent) {
  if (baseMinor <= 0 || discountPercent <= 0) {
    return 0;
  }
  final clampedPercent = discountPercent.clamp(0, 100);
  final discount = ((baseMinor * clampedPercent) / 100.0).round();
  return discount.clamp(0, baseMinor);
}

// ---------------------------------------------------------------------------
// Core domain enums
// ---------------------------------------------------------------------------

enum UserRole {
  student,
  staff,
  admin;

  String get apiValue => name;

  bool get isAdmin => this == UserRole.admin;
  bool get isStaff => this == UserRole.staff;
  bool get isOperator => this == UserRole.staff || this == UserRole.admin;

  static UserRole fromJson(Object? raw) {
    final normalized = asString(raw).trim().toLowerCase();
    return switch (normalized) {
      'admin' => UserRole.admin,
      'staff' => UserRole.staff,
      _ => UserRole.student,
    };
  }
}

enum OrderStatus {
  pending,
  preparing,
  ready,
  delivered,
  cancelled;

  String get apiValue => name;

  bool get isTerminal =>
      this == OrderStatus.delivered || this == OrderStatus.cancelled;

  bool get isLive =>
      this == OrderStatus.pending ||
      this == OrderStatus.preparing ||
      this == OrderStatus.ready;

  static OrderStatus fromJson(Object? raw) {
    final normalized = asString(raw).trim().toLowerCase();
    return switch (normalized) {
      'preparing' => OrderStatus.preparing,
      'ready' => OrderStatus.ready,
      'delivered' => OrderStatus.delivered,
      'cancelled' => OrderStatus.cancelled,
      _ => OrderStatus.pending,
    };
  }
}

enum PaymentMethod {
  cash,
  card,
  wallet;

  String get apiValue => name;

  static PaymentMethod fromJson(Object? raw) {
    final normalized = asString(raw).trim().toLowerCase();
    return switch (normalized) {
      'card' => PaymentMethod.card,
      'wallet' => PaymentMethod.wallet,
      _ => PaymentMethod.cash,
    };
  }
}

enum WalletAdjustMode {
  credit,
  deduct,
  set;

  String get apiValue => name;
}

// ---------------------------------------------------------------------------
// Auth DTOs
// ---------------------------------------------------------------------------

class UserProfile extends Equatable {
  const UserProfile({
    required this.id,
    required this.email,
    required this.role,
    required this.profilePic,
    required this.balanceMinor,
    required this.balance,
    required this.isActive,
    required this.createdAt,
  });

  factory UserProfile.fromJson(Map<String, Object?> json) {
    final minor = json.containsKey('balanceMinor')
        ? asInt(json['balanceMinor'])
        : toMinorUnits(asDouble(json['balance']));
    final major = json.containsKey('balance')
        ? asDouble(json['balance'])
        : fromMinorUnits(minor);

    return UserProfile(
      id: asString(json['id']),
      email: asString(json['email']),
      role: UserRole.fromJson(json['role']),
      profilePic: asString(json['profilePic'], 'pic2'),
      balanceMinor: minor,
      balance: major,
      isActive: asBool(json['isActive'], true),
      createdAt: asString(json['createdAt']),
    );
  }

  final String id;
  final String email;
  final UserRole role;
  final String profilePic;
  final int balanceMinor;
  final double balance;
  final bool isActive;
  final String createdAt;

  static const List<String> avatarPics = <String>['pic1', 'pic2', 'pic3'];

  static String avatarAssetForPic(String pic) {
    return switch (pic.trim().toLowerCase()) {
      'pic1' => 'assets/images/pfp1.png',
      'pic3' => 'assets/images/pfp3.png',
      _ => 'assets/images/pfp2.png',
    };
  }

  bool get isStudent => role == UserRole.student;
  bool get isAdmin => role.isAdmin;
  bool get isStaff => role.isStaff;
  bool get isOperator => role.isOperator;

  UserProfile copyWith({
    String? id,
    String? email,
    UserRole? role,
    String? profilePic,
    int? balanceMinor,
    double? balance,
    bool? isActive,
    String? createdAt,
  }) {
    final nextBalanceMinor = balanceMinor ?? this.balanceMinor;
    final nextBalance =
        balance ??
        (balanceMinor != null ? fromMinorUnits(balanceMinor) : this.balance);
    return UserProfile(
      id: id ?? this.id,
      email: email ?? this.email,
      role: role ?? this.role,
      profilePic: profilePic ?? this.profilePic,
      balanceMinor: nextBalanceMinor,
      balance: nextBalance,
      isActive: isActive ?? this.isActive,
      createdAt: createdAt ?? this.createdAt,
    );
  }

  Map<String, Object?> toJson() => <String, Object?>{
    'id': id,
    'email': email,
    'role': role.apiValue,
    'profilePic': profilePic,
    'balanceMinor': balanceMinor,
    'balance': balance,
    'isActive': isActive,
    'createdAt': createdAt,
  };

  @override
  List<Object?> get props => <Object?>[
    id,
    email,
    role,
    profilePic,
    balanceMinor,
    balance,
    isActive,
    createdAt,
  ];
}

class AuthSessionResponse extends Equatable {
  const AuthSessionResponse({required this.user, required this.tokens});

  factory AuthSessionResponse.fromJson(Map<String, Object?> json) {
    final tokensJson = asJsonMap(json['tokens']);
    return AuthSessionResponse(
      user: UserProfile.fromJson(asJsonMap(json['user'])),
      tokens: AuthTokens(
        accessToken: asString(tokensJson['accessToken']),
        refreshToken: asString(tokensJson['refreshToken']),
        expiresIn: asInt(tokensJson['expiresIn'], 900),
      ),
    );
  }

  final UserProfile user;
  final AuthTokens tokens;

  @override
  List<Object?> get props => <Object?>[user, tokens];
}

class UpdateMeResult extends Equatable {
  const UpdateMeResult({
    required this.user,
    required this.revokedSessionsCount,
  });

  factory UpdateMeResult.fromJson(Map<String, Object?> json) {
    return UpdateMeResult(
      user: UserProfile.fromJson(asJsonMap(json['user'])),
      revokedSessionsCount: asInt(json['revokedSessionsCount']),
    );
  }

  final UserProfile user;
  final int revokedSessionsCount;

  @override
  List<Object?> get props => <Object?>[user, revokedSessionsCount];
}

// ---------------------------------------------------------------------------
// Catalog & Settings DTOs
// ---------------------------------------------------------------------------

class TranslationPair extends Equatable {
  const TranslationPair({required this.en, required this.ar});

  factory TranslationPair.fromJson(Map<String, Object?> json) {
    return TranslationPair(en: asString(json['en']), ar: asString(json['ar']));
  }

  final String en;
  final String ar;

  Map<String, Object?> toJson() => <String, Object?>{'en': en, 'ar': ar};

  @override
  List<Object?> get props => <Object?>[en, ar];
}

class CategoryItem extends Equatable {
  const CategoryItem({
    required this.id,
    required this.slug,
    required this.nameKey,
    required this.displayOrder,
    required this.isArchive,
    required this.productIds,
  });

  factory CategoryItem.fromJson(Map<String, Object?> json) {
    return CategoryItem(
      id: asString(json['id']),
      slug: asString(json['slug']),
      nameKey: asString(json['nameKey']),
      displayOrder: asInt(json['displayOrder']),
      isArchive: asBool(json['isArchive']),
      productIds: asStringList(json['productIds']),
    );
  }

  final String id;
  final String slug;
  final String nameKey;
  final int displayOrder;
  final bool isArchive;
  final List<String> productIds;

  CategoryItem copyWith({
    String? id,
    String? slug,
    String? nameKey,
    int? displayOrder,
    bool? isArchive,
    List<String>? productIds,
  }) {
    return CategoryItem(
      id: id ?? this.id,
      slug: slug ?? this.slug,
      nameKey: nameKey ?? this.nameKey,
      displayOrder: displayOrder ?? this.displayOrder,
      isArchive: isArchive ?? this.isArchive,
      productIds: productIds ?? this.productIds,
    );
  }

  Map<String, Object?> toJson() => <String, Object?>{
    'id': id,
    'slug': slug,
    'nameKey': nameKey,
    'displayOrder': displayOrder,
    'isArchive': isArchive,
    'productIds': productIds,
  };

  @override
  List<Object?> get props => <Object?>[
    id,
    slug,
    nameKey,
    displayOrder,
    isArchive,
    productIds,
  ];
}

class ProductItem extends Equatable {
  const ProductItem({
    required this.id,
    required this.slug,
    required this.categoryId,
    required this.categorySlug,
    required this.nameKey,
    required this.descriptionKey,
    required this.priceMinor,
    required this.price,
    required this.quantity,
    required this.isUnlimited,
    required this.displayOrder,
    required this.imageUrl,
    required this.isArchived,
  });

  factory ProductItem.fromJson(Map<String, Object?> json) {
    final minor = json.containsKey('priceMinor')
        ? asInt(json['priceMinor'])
        : toMinorUnits(asDouble(json['price']));
    final major = json.containsKey('price')
        ? asDouble(json['price'])
        : fromMinorUnits(minor);

    return ProductItem(
      id: asString(json['id']),
      slug: asString(json['slug']),
      categoryId: asNullableString(json['categoryId']),
      categorySlug: asNullableString(json['categorySlug']),
      nameKey: asString(json['nameKey']),
      descriptionKey: asString(json['descriptionKey']),
      priceMinor: minor,
      price: major,
      quantity: asInt(json['quantity']),
      isUnlimited: asBool(json['isUnlimited']),
      displayOrder: asInt(json['displayOrder']),
      imageUrl: asString(json['imageUrl']),
      isArchived: asBool(json['isArchived']),
    );
  }

  final String id;
  final String slug;
  final String? categoryId;
  final String? categorySlug;
  final String nameKey;
  final String descriptionKey;
  final int priceMinor;
  final double price;
  final int quantity;
  final bool isUnlimited;
  final int displayOrder;
  final String imageUrl;
  final bool isArchived;

  bool get isAvailable => !isArchived && (isUnlimited || quantity > 0);
  bool get isOutOfStock => !isUnlimited && quantity <= 0;
  bool get isLowStock => !isUnlimited && quantity > 0 && quantity <= 5;

  bool canOrderQuantity(int requested) {
    if (isArchived || requested <= 0) {
      return false;
    }
    return isUnlimited || quantity >= requested;
  }

  ProductItem copyWith({
    String? id,
    String? slug,
    Object? categoryId = _sentinel,
    Object? categorySlug = _sentinel,
    String? nameKey,
    String? descriptionKey,
    int? priceMinor,
    double? price,
    int? quantity,
    bool? isUnlimited,
    int? displayOrder,
    String? imageUrl,
    bool? isArchived,
  }) {
    final nextPriceMinor = priceMinor ?? this.priceMinor;
    final nextPrice =
        price ??
        (priceMinor != null ? fromMinorUnits(priceMinor) : this.price);
    return ProductItem(
      id: id ?? this.id,
      slug: slug ?? this.slug,
      categoryId: categoryId == _sentinel
          ? this.categoryId
          : categoryId as String?,
      categorySlug: categorySlug == _sentinel
          ? this.categorySlug
          : categorySlug as String?,
      nameKey: nameKey ?? this.nameKey,
      descriptionKey: descriptionKey ?? this.descriptionKey,
      priceMinor: nextPriceMinor,
      price: nextPrice,
      quantity: quantity ?? this.quantity,
      isUnlimited: isUnlimited ?? this.isUnlimited,
      displayOrder: displayOrder ?? this.displayOrder,
      imageUrl: imageUrl ?? this.imageUrl,
      isArchived: isArchived ?? this.isArchived,
    );
  }

  Map<String, Object?> toJson() => <String, Object?>{
    'id': id,
    'slug': slug,
    'categoryId': categoryId,
    'categorySlug': categorySlug,
    'nameKey': nameKey,
    'descriptionKey': descriptionKey,
    'priceMinor': priceMinor,
    'price': price,
    'quantity': quantity,
    'isUnlimited': isUnlimited,
    'displayOrder': displayOrder,
    'imageUrl': imageUrl,
    'isArchived': isArchived,
  };

  @override
  List<Object?> get props => <Object?>[
    id,
    slug,
    categoryId,
    categorySlug,
    nameKey,
    descriptionKey,
    priceMinor,
    price,
    quantity,
    isUnlimited,
    displayOrder,
    imageUrl,
    isArchived,
  ];
}

class BundleRequirementItem extends Equatable {
  const BundleRequirementItem({
    required this.productId,
    required this.productSlug,
    required this.requiredQuantity,
    required this.displayOrder,
  });

  factory BundleRequirementItem.fromJson(Map<String, Object?> json) {
    return BundleRequirementItem(
      productId: asString(json['productId']),
      productSlug: asString(json['productSlug']),
      requiredQuantity: asInt(json['requiredQuantity'], 1).clamp(1, 50),
      displayOrder: asInt(json['displayOrder']),
    );
  }

  final String productId;
  final String productSlug;
  final int requiredQuantity;
  final int displayOrder;

  Map<String, Object?> toJson() => <String, Object?>{
    'productId': productId,
    'productSlug': productSlug,
    'requiredQuantity': requiredQuantity,
    'displayOrder': displayOrder,
  };

  @override
  List<Object?> get props => <Object?>[
    productId,
    productSlug,
    requiredQuantity,
    displayOrder,
  ];
}

class BundleItem extends Equatable {
  const BundleItem({
    required this.id,
    required this.slug,
    required this.nameKey,
    required this.descriptionKey,
    required this.discountPercent,
    required this.isSuggestion,
    required this.isActive,
    required this.displayOrder,
    required this.itemIds,
    required this.items,
  });

  factory BundleItem.fromJson(Map<String, Object?> json) {
    final rawItems = asJsonList(json['items'])
        .map((Object? e) => BundleRequirementItem.fromJson(asJsonMap(e)))
        .toList(growable: false);
    final rawIds = asStringList(json['itemIds']);
    final effectiveIds = rawIds.isNotEmpty
        ? rawIds
        : rawItems.map((BundleRequirementItem i) => i.productId).toList(growable: false);

    return BundleItem(
      id: asString(json['id']),
      slug: asString(json['slug']),
      nameKey: asString(json['nameKey']),
      descriptionKey: asString(json['descriptionKey']),
      discountPercent: asInt(json['discountPercent']),
      isSuggestion: asBool(json['isSuggestion']),
      isActive: asBool(json['isActive'], true),
      displayOrder: asInt(json['displayOrder']),
      itemIds: effectiveIds,
      items: rawItems,
    );
  }

  final String id;
  final String slug;
  final String nameKey;
  final String descriptionKey;
  final int discountPercent;
  final bool isSuggestion;
  final bool isActive;
  final int displayOrder;
  final List<String> itemIds;
  final List<BundleRequirementItem> items;

  Map<String, Object?> toJson() => <String, Object?>{
    'id': id,
    'slug': slug,
    'nameKey': nameKey,
    'descriptionKey': descriptionKey,
    'discountPercent': discountPercent,
    'isSuggestion': isSuggestion,
    'isActive': isActive,
    'displayOrder': displayOrder,
    'itemIds': itemIds,
    'items': items.map((BundleRequirementItem e) => e.toJson()).toList(growable: false),
  };

  @override
  List<Object?> get props => <Object?>[
    id,
    slug,
    nameKey,
    descriptionKey,
    discountPercent,
    isSuggestion,
    isActive,
    displayOrder,
    itemIds,
    items,
  ];
}

class PaymentMethodsConfig extends Equatable {
  const PaymentMethodsConfig({
    required this.cash,
    required this.card,
    required this.wallet,
  });

  factory PaymentMethodsConfig.fromJson(Map<String, Object?> json) {
    return PaymentMethodsConfig(
      cash: asBool(json['cash'], true),
      card: asBool(json['card'], true),
      wallet: asBool(json['wallet'], true),
    );
  }

  static const PaymentMethodsConfig defaults = PaymentMethodsConfig(
    cash: true,
    card: true,
    wallet: true,
  );

  final bool cash;
  final bool card;
  final bool wallet;

  List<String> get enabledKeys => <String>[
    if (cash) 'cash',
    if (card) 'card',
    if (wallet) 'wallet',
  ];

  bool isEnabled(PaymentMethod method) {
    return switch (method) {
      PaymentMethod.cash => cash,
      PaymentMethod.card => card,
      PaymentMethod.wallet => wallet,
    };
  }

  PaymentMethodsConfig copyWith({bool? cash, bool? card, bool? wallet}) {
    return PaymentMethodsConfig(
      cash: cash ?? this.cash,
      card: card ?? this.card,
      wallet: wallet ?? this.wallet,
    );
  }

  Map<String, Object?> toJson() => <String, Object?>{
    'cash': cash,
    'card': card,
    'wallet': wallet,
  };

  @override
  List<Object?> get props => <Object?>[cash, card, wallet];
}

class CanteenSettings extends Equatable {
  const CanteenSettings({
    required this.canteenOpen,
    required this.paymentMethods,
    required this.currencySymbol,
    required this.currencySymbolAr,
    required this.catalogVersion,
  });

  factory CanteenSettings.fromJson(Map<String, Object?> json) {
    return CanteenSettings(
      canteenOpen: asBool(json['canteenOpen'], true),
      paymentMethods: PaymentMethodsConfig.fromJson(
        asJsonMap(json['paymentMethods']),
      ),
      currencySymbol: asString(json['currencySymbol'], 'EGP'),
      currencySymbolAr: asString(json['currencySymbolAr'], 'ج.م'),
      catalogVersion: asInt(json['catalogVersion'], 1),
    );
  }

  static const CanteenSettings defaults = CanteenSettings(
    canteenOpen: true,
    paymentMethods: PaymentMethodsConfig.defaults,
    currencySymbol: 'EGP',
    currencySymbolAr: 'ج.م',
    catalogVersion: 1,
  );

  final bool canteenOpen;
  final PaymentMethodsConfig paymentMethods;
  final String currencySymbol;
  final String currencySymbolAr;
  final int catalogVersion;

  CanteenSettings copyWith({
    bool? canteenOpen,
    PaymentMethodsConfig? paymentMethods,
    String? currencySymbol,
    String? currencySymbolAr,
    int? catalogVersion,
  }) {
    return CanteenSettings(
      canteenOpen: canteenOpen ?? this.canteenOpen,
      paymentMethods: paymentMethods ?? this.paymentMethods,
      currencySymbol: currencySymbol ?? this.currencySymbol,
      currencySymbolAr: currencySymbolAr ?? this.currencySymbolAr,
      catalogVersion: catalogVersion ?? this.catalogVersion,
    );
  }

  Map<String, Object?> toJson() => <String, Object?>{
    'canteenOpen': canteenOpen,
    'paymentMethods': paymentMethods.toJson(),
    'currencySymbol': currencySymbol,
    'currencySymbolAr': currencySymbolAr,
    'catalogVersion': catalogVersion,
  };

  @override
  List<Object?> get props => <Object?>[
    canteenOpen,
    paymentMethods,
    currencySymbol,
    currencySymbolAr,
    catalogVersion,
  ];
}

class BootstrapData extends Equatable {
  const BootstrapData({
    required this.categories,
    required this.products,
    required this.bundles,
    required this.translations,
    required this.settings,
  });

  factory BootstrapData.fromJson(Map<String, Object?> json) {
    final categories = asJsonList(json['categories'])
        .map((Object? e) => CategoryItem.fromJson(asJsonMap(e)))
        .toList(growable: false);
    final products = asJsonList(json['products'])
        .map((Object? e) => ProductItem.fromJson(asJsonMap(e)))
        .toList(growable: false);
    final bundles = asJsonList(json['bundles'])
        .map((Object? e) => BundleItem.fromJson(asJsonMap(e)))
        .toList(growable: false);

    final rawTranslations = asJsonMap(json['translations']);
    final translations = <String, TranslationPair>{};
    rawTranslations.forEach((String key, Object? value) {
      translations[key] = TranslationPair.fromJson(asJsonMap(value));
    });

    return BootstrapData(
      categories: categories,
      products: products,
      bundles: bundles,
      translations: translations,
      settings: CanteenSettings.fromJson(asJsonMap(json['settings'])),
    );
  }

  final List<CategoryItem> categories;
  final List<ProductItem> products;
  final List<BundleItem> bundles;
  final Map<String, TranslationPair> translations;
  final CanteenSettings settings;

  Map<String, Object?> toJson() => <String, Object?>{
    'categories': categories.map((CategoryItem c) => c.toJson()).toList(growable: false),
    'products': products.map((ProductItem p) => p.toJson()).toList(growable: false),
    'bundles': bundles.map((BundleItem b) => b.toJson()).toList(growable: false),
    'translations': translations.map(
      (String k, TranslationPair v) => MapEntry<String, Object?>(k, v.toJson()),
    ),
    'settings': settings.toJson(),
  };

  @override
  List<Object?> get props => <Object?>[
    categories,
    products,
    bundles,
    translations,
    settings,
  ];
}

// ---------------------------------------------------------------------------
// Orders & Pricing DTOs
// ---------------------------------------------------------------------------

class OrderLineInput extends Equatable {
  const OrderLineInput({required this.productId, required this.quantity});

  final String productId;
  final int quantity;

  Map<String, Object?> toJson() => <String, Object?>{
    'productId': productId,
    'quantity': quantity,
  };

  @override
  List<Object?> get props => <Object?>[productId, quantity];
}

class PricedRegularItem extends Equatable {
  const PricedRegularItem({
    required this.productId,
    required this.slug,
    required this.nameKey,
    required this.quantity,
    required this.unitPriceMinor,
    required this.unitPrice,
    required this.lineTotalMinor,
    required this.lineTotal,
  });

  factory PricedRegularItem.fromJson(Map<String, Object?> json) {
    final unitMinor = json.containsKey('unitPriceMinor')
        ? asInt(json['unitPriceMinor'])
        : toMinorUnits(asDouble(json['unitPrice']));
    final lineMinor = json.containsKey('lineTotalMinor')
        ? asInt(json['lineTotalMinor'])
        : toMinorUnits(asDouble(json['lineTotal']));

    return PricedRegularItem(
      productId: asString(json['productId']),
      slug: asString(json['slug']),
      nameKey: asString(json['nameKey']),
      quantity: asInt(json['quantity'], 1),
      unitPriceMinor: unitMinor,
      unitPrice: json.containsKey('unitPrice')
          ? asDouble(json['unitPrice'])
          : fromMinorUnits(unitMinor),
      lineTotalMinor: lineMinor,
      lineTotal: json.containsKey('lineTotal')
          ? asDouble(json['lineTotal'])
          : fromMinorUnits(lineMinor),
    );
  }

  final String productId;
  final String slug;
  final String nameKey;
  final int quantity;
  final int unitPriceMinor;
  final double unitPrice;
  final int lineTotalMinor;
  final double lineTotal;

  @override
  List<Object?> get props => <Object?>[
    productId,
    slug,
    nameKey,
    quantity,
    unitPriceMinor,
    unitPrice,
    lineTotalMinor,
    lineTotal,
  ];
}

class PricedBundleDiscount extends Equatable {
  const PricedBundleDiscount({
    required this.bundleId,
    required this.slug,
    required this.nameKey,
    required this.discountPercent,
    required this.qualifyingSets,
    required this.singleSetDiscountMinor,
    required this.totalDiscountMinor,
    required this.totalDiscount,
  });

  factory PricedBundleDiscount.fromJson(Map<String, Object?> json) {
    final totalMinor = json.containsKey('totalDiscountMinor')
        ? asInt(json['totalDiscountMinor'])
        : toMinorUnits(asDouble(json['totalDiscount']));
    return PricedBundleDiscount(
      bundleId: asString(json['bundleId']),
      slug: asString(json['slug']),
      nameKey: asString(json['nameKey']),
      discountPercent: asInt(json['discountPercent']),
      qualifyingSets: asInt(json['qualifyingSets'], 1),
      singleSetDiscountMinor: asInt(json['singleSetDiscountMinor']),
      totalDiscountMinor: totalMinor,
      totalDiscount: json.containsKey('totalDiscount')
          ? asDouble(json['totalDiscount'])
          : fromMinorUnits(totalMinor),
    );
  }

  final String bundleId;
  final String slug;
  final String nameKey;
  final int discountPercent;
  final int qualifyingSets;
  final int singleSetDiscountMinor;
  final int totalDiscountMinor;
  final double totalDiscount;

  @override
  List<Object?> get props => <Object?>[
    bundleId,
    slug,
    nameKey,
    discountPercent,
    qualifyingSets,
    singleSetDiscountMinor,
    totalDiscountMinor,
    totalDiscount,
  ];
}

class OrderPricing extends Equatable {
  const OrderPricing({
    required this.regularItems,
    required this.appliedBundles,
    required this.subtotalMinor,
    required this.subtotal,
    required this.discountMinor,
    required this.discount,
    required this.totalAmountMinor,
    required this.totalAmount,
  });

  factory OrderPricing.fromJson(Map<String, Object?> json) {
    final subtotalMinor = json.containsKey('subtotalMinor')
        ? asInt(json['subtotalMinor'])
        : toMinorUnits(asDouble(json['subtotal']));
    final discountMinor = json.containsKey('discountMinor')
        ? asInt(json['discountMinor'])
        : toMinorUnits(asDouble(json['discount']));
    final totalMinor = json.containsKey('totalAmountMinor')
        ? asInt(json['totalAmountMinor'])
        : toMinorUnits(asDouble(json['totalAmount']));

    return OrderPricing(
      regularItems: asJsonList(json['regularItems'])
          .map((Object? e) => PricedRegularItem.fromJson(asJsonMap(e)))
          .toList(growable: false),
      appliedBundles: asJsonList(json['appliedBundles'])
          .map((Object? e) => PricedBundleDiscount.fromJson(asJsonMap(e)))
          .toList(growable: false),
      subtotalMinor: subtotalMinor,
      subtotal: json.containsKey('subtotal')
          ? asDouble(json['subtotal'])
          : fromMinorUnits(subtotalMinor),
      discountMinor: discountMinor,
      discount: json.containsKey('discount')
          ? asDouble(json['discount'])
          : fromMinorUnits(discountMinor),
      totalAmountMinor: totalMinor,
      totalAmount: json.containsKey('totalAmount')
          ? asDouble(json['totalAmount'])
          : fromMinorUnits(totalMinor),
    );
  }

  static const OrderPricing empty = OrderPricing(
    regularItems: <PricedRegularItem>[],
    appliedBundles: <PricedBundleDiscount>[],
    subtotalMinor: 0,
    subtotal: 0.0,
    discountMinor: 0,
    discount: 0.0,
    totalAmountMinor: 0,
    totalAmount: 0.0,
  );

  final List<PricedRegularItem> regularItems;
  final List<PricedBundleDiscount> appliedBundles;
  final int subtotalMinor;
  final double subtotal;
  final int discountMinor;
  final double discount;
  final int totalAmountMinor;
  final double totalAmount;

  bool get hasSavings => discountMinor > 0;

  @override
  List<Object?> get props => <Object?>[
    regularItems,
    appliedBundles,
    subtotalMinor,
    subtotal,
    discountMinor,
    discount,
    totalAmountMinor,
    totalAmount,
  ];
}

/// Deterministic offline mirror of backend `pricing-engine.ts` used as an
/// instant optimistic fallback while `POST /api/v1/orders/quote` resolves.
OrderPricing calculateLocalPricing({
  required Map<String, int> cart,
  required List<ProductItem> products,
  required List<BundleItem> bundles,
}) {
  if (cart.isEmpty) {
    return OrderPricing.empty;
  }

  final productById = <String, ProductItem>{
    for (final product in products) product.id: product,
  };

  final regularItems = <PricedRegularItem>[];
  final requestedQtyById = <String, int>{};
  var subtotalMinor = 0;

  cart.forEach((String productId, int qty) {
    if (qty <= 0) {
      return;
    }
    final product = productById[productId];
    if (product == null || product.isArchived) {
      return;
    }
    requestedQtyById[productId] = (requestedQtyById[productId] ?? 0) + qty;
    final lineTotalMinor = product.priceMinor * qty;
    subtotalMinor += lineTotalMinor;
    regularItems.add(
      PricedRegularItem(
        productId: product.id,
        slug: product.slug,
        nameKey: product.nameKey,
        quantity: qty,
        unitPriceMinor: product.priceMinor,
        unitPrice: product.price,
        lineTotalMinor: lineTotalMinor,
        lineTotal: fromMinorUnits(lineTotalMinor),
      ),
    );
  });

  if (requestedQtyById.isEmpty) {
    return OrderPricing.empty;
  }

  final candidates = <_BundleCandidate>[];
  for (final bundle in bundles) {
    if (!bundle.isActive || bundle.isSuggestion || bundle.discountPercent <= 0) {
      continue;
    }

    final reqMap = <String, int>{};
    if (bundle.items.isNotEmpty) {
      for (final req in bundle.items) {
        if (req.requiredQuantity <= 0) {
          reqMap.clear();
          break;
        }
        reqMap[req.productId] =
            (reqMap[req.productId] ?? 0) + req.requiredQuantity;
      }
    } else if (bundle.itemIds.isNotEmpty) {
      for (final productId in bundle.itemIds) {
        reqMap[productId] = (reqMap[productId] ?? 0) + 1;
      }
    }

    if (reqMap.isEmpty) {
      continue;
    }

    var singleSetBaseMinor = 0;
    var validBundle = true;
    reqMap.forEach((String productId, int reqQty) {
      final comp = productById[productId];
      if (comp == null || comp.isArchived) {
        validBundle = false;
        return;
      }
      singleSetBaseMinor += comp.priceMinor * reqQty;
    });

    if (!validBundle || singleSetBaseMinor <= 0) {
      continue;
    }

    final singleSetDiscountMinor = calculatePercentageDiscountMinor(
      singleSetBaseMinor,
      bundle.discountPercent,
    );
    if (singleSetDiscountMinor <= 0) {
      continue;
    }

    candidates.add(
      _BundleCandidate(
        bundle: bundle,
        requiredQtyByProductId: reqMap,
        singleSetDiscountMinor: singleSetDiscountMinor,
      ),
    );
  }

  candidates.sort((_BundleCandidate a, _BundleCandidate b) {
    if (b.singleSetDiscountMinor != a.singleSetDiscountMinor) {
      return b.singleSetDiscountMinor.compareTo(a.singleSetDiscountMinor);
    }
    if (b.bundle.discountPercent != a.bundle.discountPercent) {
      return b.bundle.discountPercent.compareTo(a.bundle.discountPercent);
    }
    if (a.bundle.displayOrder != b.bundle.displayOrder) {
      return a.bundle.displayOrder.compareTo(b.bundle.displayOrder);
    }
    final slugDiff = a.bundle.slug.compareTo(b.bundle.slug);
    if (slugDiff != 0) {
      return slugDiff;
    }
    return a.bundle.id.compareTo(b.bundle.id);
  });

  final remainingQtyById = Map<String, int>.from(requestedQtyById);
  final appliedBundles = <PricedBundleDiscount>[];
  var rawDiscountMinor = 0;

  for (final candidate in candidates) {
    int? qualifyingSets;
    candidate.requiredQtyByProductId.forEach((String productId, int reqQty) {
      final remaining = remainingQtyById[productId] ?? 0;
      final setsForProduct = remaining ~/ reqQty;
      if (qualifyingSets == null || setsForProduct < qualifyingSets!) {
        qualifyingSets = setsForProduct;
      }
    });

    final sets = qualifyingSets ?? 0;
    if (sets <= 0) {
      continue;
    }

    candidate.requiredQtyByProductId.forEach((String productId, int reqQty) {
      remainingQtyById[productId] =
          (remainingQtyById[productId] ?? 0) - sets * reqQty;
    });

    final totalDiscountMinor = candidate.singleSetDiscountMinor * sets;
    rawDiscountMinor += totalDiscountMinor;
    appliedBundles.add(
      PricedBundleDiscount(
        bundleId: candidate.bundle.id,
        slug: candidate.bundle.slug,
        nameKey: candidate.bundle.nameKey,
        discountPercent: candidate.bundle.discountPercent,
        qualifyingSets: sets,
        singleSetDiscountMinor: candidate.singleSetDiscountMinor,
        totalDiscountMinor: totalDiscountMinor,
        totalDiscount: fromMinorUnits(totalDiscountMinor),
      ),
    );
  }

  final discountMinor = rawDiscountMinor.clamp(0, subtotalMinor);
  final totalAmountMinor = subtotalMinor - discountMinor;

  return OrderPricing(
    regularItems: regularItems,
    appliedBundles: appliedBundles,
    subtotalMinor: subtotalMinor,
    subtotal: fromMinorUnits(subtotalMinor),
    discountMinor: discountMinor,
    discount: fromMinorUnits(discountMinor),
    totalAmountMinor: totalAmountMinor,
    totalAmount: fromMinorUnits(totalAmountMinor),
  );
}

class _BundleCandidate {
  const _BundleCandidate({
    required this.bundle,
    required this.requiredQtyByProductId,
    required this.singleSetDiscountMinor,
  });

  final BundleItem bundle;
  final Map<String, int> requiredQtyByProductId;
  final int singleSetDiscountMinor;
}

class OrderItemModel extends Equatable {
  const OrderItemModel({
    required this.id,
    required this.productId,
    required this.bundleId,
    required this.productSlug,
    required this.nameKey,
    required this.quantity,
    required this.unitPriceMinor,
    required this.unitPrice,
    required this.isDiscount,
  });

  factory OrderItemModel.fromJson(Map<String, Object?> json) {
    final minor = json.containsKey('unitPriceMinor')
        ? asInt(json['unitPriceMinor'])
        : toMinorUnits(asDouble(json['unitPrice']));
    final major = json.containsKey('unitPrice')
        ? asDouble(json['unitPrice'])
        : fromMinorUnits(minor);

    return OrderItemModel(
      id: asString(json['id']),
      productId: asNullableString(json['productId']),
      bundleId: asNullableString(json['bundleId']),
      productSlug: asString(json['productSlug']),
      nameKey: asString(json['nameKey']),
      quantity: asInt(json['quantity'], 1),
      unitPriceMinor: minor,
      unitPrice: major,
      isDiscount: asBool(json['isDiscount']),
    );
  }

  final String id;
  final String? productId;
  final String? bundleId;
  final String productSlug;
  final String nameKey;
  final int quantity;
  final int unitPriceMinor;
  final double unitPrice;
  final bool isDiscount;

  @override
  List<Object?> get props => <Object?>[
    id,
    productId,
    bundleId,
    productSlug,
    nameKey,
    quantity,
    unitPriceMinor,
    unitPrice,
    isDiscount,
  ];
}

class OrderModel extends Equatable {
  const OrderModel({
    required this.id,
    required this.orderNumber,
    required this.pickupSequence,
    required this.businessDate,
    required this.userId,
    required this.userEmail,
    required this.userProfilePic,
    required this.subtotalMinor,
    required this.subtotal,
    required this.discountMinor,
    required this.discount,
    required this.totalAmountMinor,
    required this.totalAmount,
    required this.status,
    required this.paymentMethod,
    required this.readyNotifiedAt,
    required this.cancelledAt,
    required this.cancelledBy,
    required this.cancelReason,
    required this.createdAt,
    required this.updatedAt,
    required this.items,
  });

  factory OrderModel.fromJson(Map<String, Object?> json) {
    final subtotalMinor = json.containsKey('subtotalMinor')
        ? asInt(json['subtotalMinor'])
        : toMinorUnits(asDouble(json['subtotal']));
    final discountMinor = json.containsKey('discountMinor')
        ? asInt(json['discountMinor'])
        : toMinorUnits(asDouble(json['discount']));
    final totalMinor = json.containsKey('totalAmountMinor')
        ? asInt(json['totalAmountMinor'])
        : toMinorUnits(asDouble(json['totalAmount']));

    return OrderModel(
      id: asString(json['id']),
      orderNumber: asString(json['orderNumber']),
      pickupSequence: asInt(json['pickupSequence'], 1),
      businessDate: asString(json['businessDate']),
      userId: asNullableString(json['userId']),
      userEmail: asNullableString(json['userEmail']),
      userProfilePic: asNullableString(json['userProfilePic']),
      subtotalMinor: subtotalMinor,
      subtotal: json.containsKey('subtotal')
          ? asDouble(json['subtotal'])
          : fromMinorUnits(subtotalMinor),
      discountMinor: discountMinor,
      discount: json.containsKey('discount')
          ? asDouble(json['discount'])
          : fromMinorUnits(discountMinor),
      totalAmountMinor: totalMinor,
      totalAmount: json.containsKey('totalAmount')
          ? asDouble(json['totalAmount'])
          : fromMinorUnits(totalMinor),
      status: OrderStatus.fromJson(json['status']),
      paymentMethod: PaymentMethod.fromJson(json['paymentMethod']),
      readyNotifiedAt: asNullableString(json['readyNotifiedAt']),
      cancelledAt: asNullableString(json['cancelledAt']),
      cancelledBy: asNullableString(json['cancelledBy']),
      cancelReason: asNullableString(json['cancelReason']),
      createdAt: asString(json['createdAt']),
      updatedAt: asString(json['updatedAt']),
      items: asJsonList(json['items'])
          .map((Object? e) => OrderItemModel.fromJson(asJsonMap(e)))
          .toList(growable: false),
    );
  }

  final String id;
  final String orderNumber;
  final int pickupSequence;
  final String businessDate;
  final String? userId;
  final String? userEmail;
  final String? userProfilePic;
  final int subtotalMinor;
  final double subtotal;
  final int discountMinor;
  final double discount;
  final int totalAmountMinor;
  final double totalAmount;
  final OrderStatus status;
  final PaymentMethod paymentMethod;
  final String? readyNotifiedAt;
  final String? cancelledAt;
  final String? cancelledBy;
  final String? cancelReason;
  final String createdAt;
  final String updatedAt;
  final List<OrderItemModel> items;

  DateTime? get createdDateTime => DateTime.tryParse(createdAt);

  static String formatPickupCode(int pickupSequence) =>
      '#${pickupSequence.toString().padLeft(3, '0')}';

  String get pickupCode => pickupSequence > 0
      ? formatPickupCode(pickupSequence)
      : orderNumber;

  List<OrderItemModel> get regularItems => items
      .where((OrderItemModel i) => !i.isDiscount)
      .toList(growable: false);

  List<OrderItemModel> get discountItems => items
      .where((OrderItemModel i) => i.isDiscount)
      .toList(growable: false);

  int get totalItemCount => regularItems.fold<int>(
    0,
    (int sum, OrderItemModel item) => sum + item.quantity,
  );

  OrderModel copyWith({
    OrderStatus? status,
    Object? cancelledAt = _sentinel,
    Object? cancelledBy = _sentinel,
    Object? cancelReason = _sentinel,
    String? updatedAt,
  }) {
    return OrderModel(
      id: id,
      orderNumber: orderNumber,
      pickupSequence: pickupSequence,
      businessDate: businessDate,
      userId: userId,
      userEmail: userEmail,
      userProfilePic: userProfilePic,
      subtotalMinor: subtotalMinor,
      subtotal: subtotal,
      discountMinor: discountMinor,
      discount: discount,
      totalAmountMinor: totalAmountMinor,
      totalAmount: totalAmount,
      status: status ?? this.status,
      paymentMethod: paymentMethod,
      readyNotifiedAt: readyNotifiedAt,
      cancelledAt: cancelledAt == _sentinel
          ? this.cancelledAt
          : cancelledAt as String?,
      cancelledBy: cancelledBy == _sentinel
          ? this.cancelledBy
          : cancelledBy as String?,
      cancelReason: cancelReason == _sentinel
          ? this.cancelReason
          : cancelReason as String?,
      createdAt: createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
      items: items,
    );
  }

  @override
  List<Object?> get props => <Object?>[
    id,
    orderNumber,
    pickupSequence,
    businessDate,
    userId,
    userEmail,
    userProfilePic,
    subtotalMinor,
    subtotal,
    discountMinor,
    discount,
    totalAmountMinor,
    totalAmount,
    status,
    paymentMethod,
    readyNotifiedAt,
    cancelledAt,
    cancelledBy,
    cancelReason,
    createdAt,
    updatedAt,
    items,
  ];
}

class CreateOrderResult extends Equatable {
  const CreateOrderResult({
    required this.order,
    required this.pricing,
    required this.walletBalanceMinor,
    required this.walletBalance,
  });

  factory CreateOrderResult.fromJson(Map<String, Object?> json) {
    return CreateOrderResult(
      order: OrderModel.fromJson(asJsonMap(json['order'])),
      pricing: OrderPricing.fromJson(asJsonMap(json['pricing'])),
      walletBalanceMinor: asNullableInt(json['walletBalanceMinor']),
      walletBalance: asNullableDouble(json['walletBalance']),
    );
  }

  final OrderModel order;
  final OrderPricing pricing;
  final int? walletBalanceMinor;
  final double? walletBalance;

  @override
  List<Object?> get props => <Object?>[
    order,
    pricing,
    walletBalanceMinor,
    walletBalance,
  ];
}

// ---------------------------------------------------------------------------
// Pagination & Wallet DTOs
// ---------------------------------------------------------------------------

class PaginationMeta extends Equatable {
  const PaginationMeta({
    required this.limit,
    required this.nextCursor,
    required this.hasMore,
  });

  factory PaginationMeta.fromJson(Map<String, Object?> json) {
    return PaginationMeta(
      limit: asInt(json['limit'], 20),
      nextCursor: asNullableString(json['nextCursor']),
      hasMore: asBool(json['hasMore']),
    );
  }

  final int limit;
  final String? nextCursor;
  final bool hasMore;

  @override
  List<Object?> get props => <Object?>[limit, nextCursor, hasMore];
}

class PaginatedList<T> {
  const PaginatedList({required this.data, required this.meta});

  final List<T> data;
  final PaginationMeta meta;
}

class WalletBalance extends Equatable {
  const WalletBalance({
    required this.userId,
    required this.email,
    required this.balanceMinor,
    required this.balance,
    required this.updatedAt,
  });

  factory WalletBalance.fromJson(Map<String, Object?> json) {
    final minor = json.containsKey('balanceMinor')
        ? asInt(json['balanceMinor'])
        : toMinorUnits(asDouble(json['balance']));
    return WalletBalance(
      userId: asString(json['userId']),
      email: asString(json['email']),
      balanceMinor: minor,
      balance: json.containsKey('balance')
          ? asDouble(json['balance'])
          : fromMinorUnits(minor),
      updatedAt: asString(json['updatedAt']),
    );
  }

  final String userId;
  final String email;
  final int balanceMinor;
  final double balance;
  final String updatedAt;

  @override
  List<Object?> get props => <Object?>[
    userId,
    email,
    balanceMinor,
    balance,
    updatedAt,
  ];
}

class WalletTransactionItem extends Equatable {
  const WalletTransactionItem({
    required this.id,
    required this.userId,
    required this.userEmail,
    required this.orderId,
    required this.actorUserId,
    required this.deltaMinor,
    required this.delta,
    required this.balanceAfterMinor,
    required this.balanceAfter,
    required this.reason,
    required this.actorType,
    required this.createdAt,
  });

  factory WalletTransactionItem.fromJson(Map<String, Object?> json) {
    final deltaMinor = json.containsKey('deltaMinor')
        ? asInt(json['deltaMinor'])
        : toMinorUnits(asDouble(json['delta']));
    final balanceAfterMinor = json.containsKey('balanceAfterMinor')
        ? asInt(json['balanceAfterMinor'])
        : toMinorUnits(asDouble(json['balanceAfter']));

    return WalletTransactionItem(
      id: asString(json['id']),
      userId: asString(json['userId']),
      userEmail: asNullableString(json['userEmail']),
      orderId: asNullableString(json['orderId']),
      actorUserId: asNullableString(json['actorUserId']),
      deltaMinor: deltaMinor,
      delta: json.containsKey('delta')
          ? asDouble(json['delta'])
          : fromMinorUnits(deltaMinor),
      balanceAfterMinor: balanceAfterMinor,
      balanceAfter: json.containsKey('balanceAfter')
          ? asDouble(json['balanceAfter'])
          : fromMinorUnits(balanceAfterMinor),
      reason: asString(json['reason']),
      actorType: asString(json['actorType'], 'system'),
      createdAt: asString(json['createdAt']),
    );
  }

  final String id;
  final String userId;
  final String? userEmail;
  final String? orderId;
  final String? actorUserId;
  final int deltaMinor;
  final double delta;
  final int balanceAfterMinor;
  final double balanceAfter;
  final String reason;
  final String actorType;
  final String createdAt;

  DateTime? get createdDateTime => DateTime.tryParse(createdAt);

  @override
  List<Object?> get props => <Object?>[
    id,
    userId,
    userEmail,
    orderId,
    actorUserId,
    deltaMinor,
    delta,
    balanceAfterMinor,
    balanceAfter,
    reason,
    actorType,
    createdAt,
  ];
}

class AdminWalletUserSummary extends Equatable {
  const AdminWalletUserSummary({
    required this.id,
    required this.email,
    required this.role,
    required this.profilePic,
    required this.balanceMinor,
    required this.balance,
    required this.orderCount,
    required this.totalSpentMinor,
    required this.totalSpent,
    required this.isActive,
    required this.createdAt,
  });

  factory AdminWalletUserSummary.fromJson(Map<String, Object?> json) {
    final balMinor = json.containsKey('balanceMinor')
        ? asInt(json['balanceMinor'])
        : toMinorUnits(asDouble(json['balance']));
    final spentMinor = json.containsKey('totalSpentMinor')
        ? asInt(json['totalSpentMinor'])
        : toMinorUnits(asDouble(json['totalSpent']));

    return AdminWalletUserSummary(
      id: asString(json['id']),
      email: asString(json['email']),
      role: UserRole.fromJson(json['role']),
      profilePic: asString(json['profilePic'], 'pic2'),
      balanceMinor: balMinor,
      balance: json.containsKey('balance')
          ? asDouble(json['balance'])
          : fromMinorUnits(balMinor),
      orderCount: asInt(json['orderCount']),
      totalSpentMinor: spentMinor,
      totalSpent: json.containsKey('totalSpent')
          ? asDouble(json['totalSpent'])
          : fromMinorUnits(spentMinor),
      isActive: asBool(json['isActive'], true),
      createdAt: asString(json['createdAt']),
    );
  }

  final String id;
  final String email;
  final UserRole role;
  final String profilePic;
  final int balanceMinor;
  final double balance;
  final int orderCount;
  final int totalSpentMinor;
  final double totalSpent;
  final bool isActive;
  final String createdAt;

  @override
  List<Object?> get props => <Object?>[
    id,
    email,
    role,
    profilePic,
    balanceMinor,
    balance,
    orderCount,
    totalSpentMinor,
    totalSpent,
    isActive,
    createdAt,
  ];
}

class AdminWalletsPage extends Equatable {
  const AdminWalletsPage({
    required this.users,
    required this.recentTransactions,
    required this.totalUsers,
    required this.totalAccounts,
    required this.limit,
    required this.offset,
    required this.hasMore,
    required this.query,
  });

  factory AdminWalletsPage.fromJson(Map<String, Object?> json) {
    return AdminWalletsPage(
      users: asJsonList(json['users'])
          .map((Object? e) => AdminWalletUserSummary.fromJson(asJsonMap(e)))
          .toList(growable: false),
      recentTransactions: asJsonList(json['recentTransactions'])
          .map((Object? e) => WalletTransactionItem.fromJson(asJsonMap(e)))
          .toList(growable: false),
      totalUsers: asInt(json['totalUsers']),
      totalAccounts: asInt(json['totalAccounts']),
      limit: asInt(json['limit'], 20),
      offset: asInt(json['offset']),
      hasMore: asBool(json['hasMore']),
      query: asString(json['query']),
    );
  }

  static const AdminWalletsPage empty = AdminWalletsPage(
    users: <AdminWalletUserSummary>[],
    recentTransactions: <WalletTransactionItem>[],
    totalUsers: 0,
    totalAccounts: 0,
    limit: 20,
    offset: 0,
    hasMore: false,
    query: '',
  );

  final List<AdminWalletUserSummary> users;
  final List<WalletTransactionItem> recentTransactions;
  final int totalUsers;
  final int totalAccounts;
  final int limit;
  final int offset;
  final bool hasMore;
  final String query;

  @override
  List<Object?> get props => <Object?>[
    users,
    recentTransactions,
    totalUsers,
    totalAccounts,
    limit,
    offset,
    hasMore,
    query,
  ];
}

class AdjustWalletResult extends Equatable {
  const AdjustWalletResult({required this.user, required this.transaction});

  factory AdjustWalletResult.fromJson(Map<String, Object?> json) {
    return AdjustWalletResult(
      user: AdminWalletUserSummary.fromJson(asJsonMap(json['user'])),
      transaction: WalletTransactionItem.fromJson(
        asJsonMap(json['transaction']),
      ),
    );
  }

  final AdminWalletUserSummary user;
  final WalletTransactionItem transaction;

  @override
  List<Object?> get props => <Object?>[user, transaction];
}

// ---------------------------------------------------------------------------
// Analytics, Media & Config Import DTOs
// ---------------------------------------------------------------------------

class SalesRankItem extends Equatable {
  const SalesRankItem({
    required this.id,
    required this.slug,
    required this.nameKey,
    required this.imageUrl,
    required this.count,
    required this.revenueMinor,
    required this.revenue,
    required this.quantity,
    required this.isUnlimited,
  });

  factory SalesRankItem.fromJson(Map<String, Object?> json) {
    final minor = json.containsKey('revenueMinor')
        ? asInt(json['revenueMinor'])
        : toMinorUnits(asDouble(json['revenue']));
    return SalesRankItem(
      id: asString(json['id']),
      slug: asString(json['slug']),
      nameKey: asString(json['nameKey']),
      imageUrl: asString(json['imageUrl']),
      count: asInt(json['count']),
      revenueMinor: minor,
      revenue: json.containsKey('revenue')
          ? asDouble(json['revenue'])
          : fromMinorUnits(minor),
      quantity: asInt(json['quantity']),
      isUnlimited: asBool(json['isUnlimited']),
    );
  }

  final String id;
  final String slug;
  final String nameKey;
  final String imageUrl;
  final int count;
  final int revenueMinor;
  final double revenue;
  final int quantity;
  final bool isUnlimited;

  @override
  List<Object?> get props => <Object?>[
    id,
    slug,
    nameKey,
    imageUrl,
    count,
    revenueMinor,
    revenue,
    quantity,
    isUnlimited,
  ];
}

class PaymentMethodBreakdownEntry extends Equatable {
  const PaymentMethodBreakdownEntry({
    required this.count,
    required this.revenueMinor,
    required this.revenue,
  });

  factory PaymentMethodBreakdownEntry.fromJson(Map<String, Object?> json) {
    final minor = json.containsKey('revenueMinor')
        ? asInt(json['revenueMinor'])
        : toMinorUnits(asDouble(json['revenue']));
    return PaymentMethodBreakdownEntry(
      count: asInt(json['count']),
      revenueMinor: minor,
      revenue: json.containsKey('revenue')
          ? asDouble(json['revenue'])
          : fromMinorUnits(minor),
    );
  }

  static const PaymentMethodBreakdownEntry empty = PaymentMethodBreakdownEntry(
    count: 0,
    revenueMinor: 0,
    revenue: 0.0,
  );

  final int count;
  final int revenueMinor;
  final double revenue;

  @override
  List<Object?> get props => <Object?>[count, revenueMinor, revenue];
}

class OrdersByStatusSummary extends Equatable {
  const OrdersByStatusSummary({
    required this.pending,
    required this.preparing,
    this.ready = 0,
    required this.delivered,
    required this.cancelled,
  });

  factory OrdersByStatusSummary.fromJson(Map<String, Object?> json) {
    return OrdersByStatusSummary(
      pending: asInt(json['pending']),
      preparing: asInt(json['preparing']),
      ready: asInt(json['ready']),
      delivered: asInt(json['delivered']),
      cancelled: asInt(json['cancelled']),
    );
  }

  static const OrdersByStatusSummary empty = OrdersByStatusSummary(
    pending: 0,
    preparing: 0,
    ready: 0,
    delivered: 0,
    cancelled: 0,
  );

  final int pending;
  final int preparing;
  final int ready;
  final int delivered;
  final int cancelled;

  @override
  List<Object?> get props => <Object?>[
    pending,
    preparing,
    ready,
    delivered,
    cancelled,
  ];
}

class RevenueByPaymentMethodSummary extends Equatable {
  const RevenueByPaymentMethodSummary({
    required this.cash,
    required this.card,
    required this.wallet,
  });

  factory RevenueByPaymentMethodSummary.fromJson(Map<String, Object?> json) {
    return RevenueByPaymentMethodSummary(
      cash: PaymentMethodBreakdownEntry.fromJson(asJsonMap(json['cash'])),
      card: PaymentMethodBreakdownEntry.fromJson(asJsonMap(json['card'])),
      wallet: PaymentMethodBreakdownEntry.fromJson(asJsonMap(json['wallet'])),
    );
  }

  static const RevenueByPaymentMethodSummary empty =
      RevenueByPaymentMethodSummary(
        cash: PaymentMethodBreakdownEntry.empty,
        card: PaymentMethodBreakdownEntry.empty,
        wallet: PaymentMethodBreakdownEntry.empty,
      );

  final PaymentMethodBreakdownEntry cash;
  final PaymentMethodBreakdownEntry card;
  final PaymentMethodBreakdownEntry wallet;

  @override
  List<Object?> get props => <Object?>[cash, card, wallet];
}

class AnalyticsData extends Equatable {
  const AnalyticsData({
    required this.totalRevenueMinor,
    required this.totalRevenue,
    required this.totalOrders,
    required this.avgOrderValueMinor,
    required this.avgOrderValue,
    required this.itemSalesRanking,
    required this.lowStockProducts,
    required this.dailyOrders,
    required this.dailyRevenueMinor,
    required this.dailyRevenue,
    required this.ordersByStatus,
    required this.revenueByPaymentMethod,
    required this.selectedMonth,
    required this.selectedYear,
    required this.availableYears,
  });

  factory AnalyticsData.fromJson(Map<String, Object?> json) {
    final totalRevMinor = json.containsKey('totalRevenueMinor')
        ? asInt(json['totalRevenueMinor'])
        : toMinorUnits(asDouble(json['totalRevenue']));
    final avgMinor = json.containsKey('avgOrderValueMinor')
        ? asInt(json['avgOrderValueMinor'])
        : toMinorUnits(asDouble(json['avgOrderValue']));

    final dailyOrdersMap = <String, int>{};
    asJsonMap(json['dailyOrders']).forEach((String k, Object? v) {
      dailyOrdersMap[k] = asInt(v);
    });

    final dailyRevenueMinorMap = <String, int>{};
    asJsonMap(json['dailyRevenueMinor']).forEach((String k, Object? v) {
      dailyRevenueMinorMap[k] = asInt(v);
    });

    final dailyRevenueMap = <String, double>{};
    asJsonMap(json['dailyRevenue']).forEach((String k, Object? v) {
      dailyRevenueMap[k] = asDouble(v);
    });

    return AnalyticsData(
      totalRevenueMinor: totalRevMinor,
      totalRevenue: json.containsKey('totalRevenue')
          ? asDouble(json['totalRevenue'])
          : fromMinorUnits(totalRevMinor),
      totalOrders: asInt(json['totalOrders']),
      avgOrderValueMinor: avgMinor,
      avgOrderValue: json.containsKey('avgOrderValue')
          ? asDouble(json['avgOrderValue'])
          : fromMinorUnits(avgMinor),
      itemSalesRanking: asJsonList(json['itemSalesRanking'])
          .map((Object? e) => SalesRankItem.fromJson(asJsonMap(e)))
          .toList(growable: false),
      lowStockProducts: asJsonList(json['lowStockProducts'])
          .map((Object? e) => SalesRankItem.fromJson(asJsonMap(e)))
          .toList(growable: false),
      dailyOrders: dailyOrdersMap,
      dailyRevenueMinor: dailyRevenueMinorMap,
      dailyRevenue: dailyRevenueMap,
      ordersByStatus: OrdersByStatusSummary.fromJson(
        asJsonMap(json['ordersByStatus']),
      ),
      revenueByPaymentMethod: RevenueByPaymentMethodSummary.fromJson(
        asJsonMap(json['revenueByPaymentMethod']),
      ),
      selectedMonth: asInt(json['selectedMonth'], DateTime.now().month),
      selectedYear: asInt(json['selectedYear'], DateTime.now().year),
      availableYears: asJsonList(json['availableYears'])
          .map((Object? e) => asInt(e))
          .where((int y) => y > 0)
          .toList(growable: false),
    );
  }

  static final AnalyticsData empty = AnalyticsData(
    totalRevenueMinor: 0,
    totalRevenue: 0.0,
    totalOrders: 0,
    avgOrderValueMinor: 0,
    avgOrderValue: 0.0,
    itemSalesRanking: const <SalesRankItem>[],
    lowStockProducts: const <SalesRankItem>[],
    dailyOrders: const <String, int>{},
    dailyRevenueMinor: const <String, int>{},
    dailyRevenue: const <String, double>{},
    ordersByStatus: OrdersByStatusSummary.empty,
    revenueByPaymentMethod: RevenueByPaymentMethodSummary.empty,
    selectedMonth: DateTime.now().month,
    selectedYear: DateTime.now().year,
    availableYears: <int>[DateTime.now().year],
  );

  final int totalRevenueMinor;
  final double totalRevenue;
  final int totalOrders;
  final int avgOrderValueMinor;
  final double avgOrderValue;
  final List<SalesRankItem> itemSalesRanking;
  final List<SalesRankItem> lowStockProducts;
  final Map<String, int> dailyOrders;
  final Map<String, int> dailyRevenueMinor;
  final Map<String, double> dailyRevenue;
  final OrdersByStatusSummary ordersByStatus;
  final RevenueByPaymentMethodSummary revenueByPaymentMethod;
  final int selectedMonth;
  final int selectedYear;
  final List<int> availableYears;

  @override
  List<Object?> get props => <Object?>[
    totalRevenueMinor,
    totalRevenue,
    totalOrders,
    avgOrderValueMinor,
    avgOrderValue,
    itemSalesRanking,
    lowStockProducts,
    dailyOrders,
    dailyRevenueMinor,
    dailyRevenue,
    ordersByStatus,
    revenueByPaymentMethod,
    selectedMonth,
    selectedYear,
    availableYears,
  ];
}

class UploadedMediaResult extends Equatable {
  const UploadedMediaResult({
    required this.key,
    required this.url,
    required this.contentType,
    required this.sizeBytes,
    required this.width,
    required this.height,
  });

  factory UploadedMediaResult.fromJson(Map<String, Object?> json) {
    return UploadedMediaResult(
      key: asString(json['key']),
      url: asString(json['url']),
      contentType: asString(json['contentType'], 'image/webp'),
      sizeBytes: asInt(json['sizeBytes']),
      width: asInt(json['width']),
      height: asInt(json['height']),
    );
  }

  final String key;
  final String url;
  final String contentType;
  final int sizeBytes;
  final int width;
  final int height;

  @override
  List<Object?> get props => <Object?>[
    key,
    url,
    contentType,
    sizeBytes,
    width,
    height,
  ];
}

class ConfigImportResult extends Equatable {
  const ConfigImportResult({
    required this.dryRun,
    required this.applied,
    required this.categoriesCount,
    required this.productsCount,
    required this.bundlesCount,
    required this.translationsCount,
    required this.catalogVersion,
  });

  factory ConfigImportResult.fromJson(Map<String, Object?> json) {
    final summary = asJsonMap(json['summary']);
    return ConfigImportResult(
      dryRun: asBool(json['dryRun']),
      applied: asBool(json['applied']),
      categoriesCount: asInt(summary['categories']),
      productsCount: asInt(summary['products']),
      bundlesCount: asInt(summary['bundles']),
      translationsCount: asInt(summary['translations']),
      catalogVersion: asNullableInt(json['catalogVersion']),
    );
  }

  final bool dryRun;
  final bool applied;
  final int categoriesCount;
  final int productsCount;
  final int bundlesCount;
  final int translationsCount;
  final int? catalogVersion;

  @override
  List<Object?> get props => <Object?>[
    dryRun,
    applied,
    categoriesCount,
    productsCount,
    bundlesCount,
    translationsCount,
    catalogVersion,
  ];
}

const Object _sentinel = Object();
