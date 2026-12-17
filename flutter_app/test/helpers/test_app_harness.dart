import 'dart:async';
import 'dart:convert';

import 'package:eva_canteen/core/models/domain_models.dart';
import 'package:eva_canteen/core/network/eva_realtime_client.dart';
import 'package:eva_canteen/core/state/app_preferences_provider.dart';
import 'package:eva_canteen/core/state/network_providers.dart';
import 'package:eva_canteen/core/storage/token_storage.dart';
import 'package:eva_canteen/features/auth/state/auth_provider.dart';
import 'package:eva_canteen/main.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

class RecordedHttpRequest {
  const RecordedHttpRequest({
    required this.method,
    required this.uri,
    required this.headers,
    this.bodyJson,
  });

  final String method;
  final Uri uri;
  final Map<String, String> headers;
  final Map<String, Object?>? bodyJson;
}

class _UserRecord {
  _UserRecord({
    required this.id,
    required this.email,
    required this.password,
    required this.role,
    required this.profilePic,
    required this.balanceMinor,
    required this.orderCount,
    required this.totalSpentMinor,
  });

  final String id;
  final String email;
  String password;
  final String role;
  String profilePic;
  int balanceMinor;
  int orderCount;
  int totalSpentMinor;

  Map<String, Object?> toProfileJson() => <String, Object?>{
    'id': id,
    'email': email,
    'role': role,
    'profilePic': profilePic,
    'balanceMinor': balanceMinor,
    'balance': fromMinorUnits(balanceMinor),
    'isActive': true,
    'createdAt': '2026-12-01T08:00:00.000Z',
  };

  Map<String, Object?> toAdminSummaryJson() => <String, Object?>{
    ...toProfileJson(),
    'orderCount': orderCount,
    'totalSpentMinor': totalSpentMinor,
    'totalSpent': fromMinorUnits(totalSpentMinor),
  };
}

class MockCanteenBackend {
  MockCanteenBackend({this.canteenOpen = true}) {
    _seedDefaults();
  }

  final List<RecordedHttpRequest> requests = <RecordedHttpRequest>[];
  final Map<String, _UserRecord> _usersById = <String, _UserRecord>{};
  final Map<String, String> _userIdByAccessToken = <String, String>{};
  final Map<String, String> _userIdByRefreshToken = <String, String>{};
  final Set<String> _usedRefreshTokens = <String>{};
  final Set<String> _expiredOnceAccessTokens = <String>{};
  final Map<String, ({String bodyHash, Map<String, Object?> response})>
  _orderIdempotency =
      <String, ({String bodyHash, Map<String, Object?> response})>{};
  final Map<String, ({String bodyHash, Map<String, Object?> response})>
  _walletIdempotency =
      <String, ({String bodyHash, Map<String, Object?> response})>{};

  bool canteenOpen;
  int _catalogVersion = 1;
  int _tokenCounter = 100;
  int _orderSequence = 101;
  int _txCounter = 10;

  late List<Map<String, Object?>> _categories;
  late List<Map<String, Object?>> _products;
  late List<Map<String, Object?>> _bundles;
  late Map<String, Map<String, String>> _translations;
  late Map<String, bool> _paymentMethods;
  late List<Map<String, Object?>> _orders;
  late List<Map<String, Object?>> _walletTransactions;

  void _seedDefaults() {
    _usersById['user-student'] = _UserRecord(
      id: 'user-student',
      email: 'student@eva.edu',
      password: 'password123',
      role: 'student',
      profilePic: 'pic2',
      balanceMinor: 20000,
      orderCount: 1,
      totalSpentMinor: 2500,
    );
    _usersById['user-staff'] = _UserRecord(
      id: 'user-staff',
      email: 'kitchen@canteen.app',
      password: 'password123',
      role: 'staff',
      profilePic: 'pic1',
      balanceMinor: 0,
      orderCount: 0,
      totalSpentMinor: 0,
    );
    _usersById['user-admin'] = _UserRecord(
      id: 'user-admin',
      email: 'admin@canteen.app',
      password: 'password123',
      role: 'admin',
      profilePic: 'pic1',
      balanceMinor: 0,
      orderCount: 0,
      totalSpentMinor: 0,
    );

    _userIdByAccessToken['access-student-1'] = 'user-student';
    _userIdByRefreshToken['refresh-student-1'] = 'user-student';
    _userIdByAccessToken['access-staff-1'] = 'user-staff';
    _userIdByRefreshToken['refresh-staff-1'] = 'user-staff';
    _userIdByAccessToken['access-admin-1'] = 'user-admin';
    _userIdByRefreshToken['refresh-admin-1'] = 'user-admin';

    _categories = <Map<String, Object?>>[
      <String, Object?>{
        'id': 'cat-sandwiches',
        'slug': 'sandwiches',
        'nameKey': 'category_sandwiches',
        'displayOrder': 0,
        'isArchive': false,
        'productIds': <String>['prod-burger', 'prod-wrap'],
      },
      <String, Object?>{
        'id': 'cat-drinks',
        'slug': 'drinks',
        'nameKey': 'category_drinks',
        'displayOrder': 1,
        'isArchive': false,
        'productIds': <String>['prod-juice', 'prod-water'],
      },
    ];

    _products = <Map<String, Object?>>[
      <String, Object?>{
        'id': 'prod-burger',
        'slug': 'classic-burger',
        'categoryId': 'cat-sandwiches',
        'categorySlug': 'sandwiches',
        'nameKey': 'item_burger',
        'descriptionKey': 'desc_burger',
        'priceMinor': 2500,
        'price': 25.0,
        'quantity': 10,
        'isUnlimited': false,
        'displayOrder': 0,
        'imageUrl': '',
        'isArchived': false,
      },
      <String, Object?>{
        'id': 'prod-wrap',
        'slug': 'turkey-wrap',
        'categoryId': 'cat-sandwiches',
        'categorySlug': 'sandwiches',
        'nameKey': 'item_wrap',
        'descriptionKey': 'desc_wrap',
        'priceMinor': 3000,
        'price': 30.0,
        'quantity': 4,
        'isUnlimited': false,
        'displayOrder': 1,
        'imageUrl': '',
        'isArchived': false,
      },
      <String, Object?>{
        'id': 'prod-juice',
        'slug': 'orange-juice',
        'categoryId': 'cat-drinks',
        'categorySlug': 'drinks',
        'nameKey': 'item_juice',
        'descriptionKey': 'desc_juice',
        'priceMinor': 1500,
        'price': 15.0,
        'quantity': 12,
        'isUnlimited': false,
        'displayOrder': 0,
        'imageUrl': '',
        'isArchived': false,
      },
      <String, Object?>{
        'id': 'prod-water',
        'slug': 'spring-water',
        'categoryId': 'cat-drinks',
        'categorySlug': 'drinks',
        'nameKey': 'item_water',
        'descriptionKey': 'desc_water',
        'priceMinor': 500,
        'price': 5.0,
        'quantity': 0,
        'isUnlimited': true,
        'displayOrder': 1,
        'imageUrl': '',
        'isArchived': false,
      },
    ];

    _bundles = <Map<String, Object?>>[
      <String, Object?>{
        'id': 'bundle-combo',
        'slug': 'breakfast-combo',
        'nameKey': 'bundle_breakfast',
        'descriptionKey': 'bundle_breakfast_desc',
        'discountPercent': 15,
        'isSuggestion': false,
        'isActive': true,
        'displayOrder': 0,
        'items': <Map<String, Object?>>[
          <String, Object?>{
            'productId': 'prod-burger',
            'productSlug': 'classic-burger',
            'requiredQuantity': 1,
            'displayOrder': 0,
          },
          <String, Object?>{
            'productId': 'prod-juice',
            'productSlug': 'orange-juice',
            'requiredQuantity': 1,
            'displayOrder': 1,
          },
        ],
      },
    ];

    _translations = <String, Map<String, String>>{
      'category_sandwiches': <String, String>{
        'en': 'Sandwiches',
        'ar': 'ساندوتشات',
      },
      'category_drinks': <String, String>{
        'en': 'Drinks',
        'ar': 'مشروبات',
      },
      'item_burger': <String, String>{
        'en': 'Classic Burger',
        'ar': 'برجر كلاسيك',
      },
      'desc_burger': <String, String>{
        'en': 'Grilled beef patty on brioche bun',
        'ar': 'برجر لحم مشوي طازج',
      },
      'item_wrap': <String, String>{
        'en': 'Turkey Wrap',
        'ar': 'راب ديك رومي',
      },
      'desc_wrap': <String, String>{
        'en': 'Smoked turkey wrap',
        'ar': 'راب ديك رومي مدخن',
      },
      'item_juice': <String, String>{
        'en': 'Orange Juice',
        'ar': 'عصير برتقال',
      },
      'desc_juice': <String, String>{
        'en': 'Fresh squeezed orange juice',
        'ar': 'عصير برتقال طازج',
      },
      'item_water': <String, String>{
        'en': 'Spring Water',
        'ar': 'مياه معدنية',
      },
      'desc_water': <String, String>{
        'en': 'Always chilled 500ml water',
        'ar': 'مياه باردة ٥٠٠ مل',
      },
      'bundle_breakfast': <String, String>{
        'en': 'Burger & Juice Combo',
        'ar': 'كومبو برجر وعصير',
      },
      'bundle_breakfast_desc': <String, String>{
        'en': 'Save 15% together',
        'ar': 'وفر ١٥٪ معاً',
      },
    };

    _paymentMethods = <String, bool>{
      'cash': true,
      'card': true,
      'wallet': true,
    };

    _orders = <Map<String, Object?>>[
      <String, Object?>{
        'id': 'ord-pending-1',
        'orderNumber': 'ORD-261216-001',
        'pickupSequence': 1,
        'businessDate': '2026-12-16',
        'userId': 'user-student',
        'userEmail': 'student@eva.edu',
        'userProfilePic': 'pic2',
        'subtotalMinor': 2500,
        'subtotal': 25.0,
        'discountMinor': 0,
        'discount': 0.0,
        'totalAmountMinor': 2500,
        'totalAmount': 25.0,
        'status': 'pending',
        'paymentMethod': 'wallet',
        'readyNotifiedAt': null,
        'cancelledAt': null,
        'cancelledBy': null,
        'cancelReason': null,
        'createdAt': '2026-12-16T08:00:00.000Z',
        'updatedAt': '2026-12-16T08:00:00.000Z',
        'items': <Map<String, Object?>>[
          <String, Object?>{
            'id': 'oi-1',
            'productId': 'prod-burger',
            'bundleId': null,
            'productSlug': 'classic-burger',
            'nameKey': 'item_burger',
            'quantity': 1,
            'unitPriceMinor': 2500,
            'unitPrice': 25.0,
            'isDiscount': false,
          },
        ],
      },
      <String, Object?>{
        'id': 'ord-delivered-0',
        'orderNumber': 'ORD-261215-009',
        'pickupSequence': 9,
        'businessDate': '2026-12-15',
        'userId': 'user-student',
        'userEmail': 'student@eva.edu',
        'userProfilePic': 'pic2',
        'subtotalMinor': 1500,
        'subtotal': 15.0,
        'discountMinor': 0,
        'discount': 0.0,
        'totalAmountMinor': 1500,
        'totalAmount': 15.0,
        'status': 'delivered',
        'paymentMethod': 'cash',
        'readyNotifiedAt': '2026-12-15T10:15:00.000Z',
        'cancelledAt': null,
        'cancelledBy': null,
        'cancelReason': null,
        'createdAt': '2026-12-15T10:00:00.000Z',
        'updatedAt': '2026-12-15T10:20:00.000Z',
        'items': <Map<String, Object?>>[
          <String, Object?>{
            'id': 'oi-0',
            'productId': 'prod-juice',
            'bundleId': null,
            'productSlug': 'orange-juice',
            'nameKey': 'item_juice',
            'quantity': 1,
            'unitPriceMinor': 1500,
            'unitPrice': 15.0,
            'isDiscount': false,
          },
        ],
      },
    ];

    _walletTransactions = <Map<String, Object?>>[
      <String, Object?>{
        'id': 'wtx-3',
        'userId': 'user-student',
        'userEmail': 'student@eva.edu',
        'orderId': 'ord-pending-1',
        'actorUserId': 'user-student',
        'deltaMinor': -2500,
        'delta': -25.0,
        'balanceAfterMinor': 20000,
        'balanceAfter': 200.0,
        'reason': 'Order ORD-261216-001',
        'actorType': 'order_payment',
        'createdAt': '2026-12-16T08:00:00.000Z',
      },
      <String, Object?>{
        'id': 'wtx-2',
        'userId': 'user-student',
        'userEmail': 'student@eva.edu',
        'orderId': null,
        'actorUserId': 'user-admin',
        'deltaMinor': 12500,
        'delta': 125.0,
        'balanceAfterMinor': 22500,
        'balanceAfter': 225.0,
        'reason': 'Cash counter top-up',
        'actorType': 'admin_credit',
        'createdAt': '2026-12-15T09:00:00.000Z',
      },
      <String, Object?>{
        'id': 'wtx-1',
        'userId': 'user-student',
        'userEmail': 'student@eva.edu',
        'orderId': null,
        'actorUserId': 'user-admin',
        'deltaMinor': 10000,
        'delta': 100.0,
        'balanceAfterMinor': 10000,
        'balanceAfter': 100.0,
        'reason': 'Opening term credit',
        'actorType': 'admin_credit',
        'createdAt': '2026-12-14T08:00:00.000Z',
      },
    ];
  }

  String get currentEtag => '"cat-v$_catalogVersion"';

  void expireAccessTokenOnce(String token) {
    _expiredOnceAccessTokens.add(token);
  }

  void addOrder(Map<String, Object?> order) {
    _orders.insert(0, order);
  }

  MockClient createHttpClient() {
    return MockClient((http.Request request) async {
      final bodyText = request.body;
      Map<String, Object?>? bodyJson;
      if (bodyText.trim().isNotEmpty) {
        final decoded = jsonDecode(bodyText);
        if (decoded is Map<Object?, Object?>) {
          bodyJson = <String, Object?>{
            for (final MapEntry<Object?, Object?> entry in decoded.entries)
              if (entry.key != null) entry.key.toString(): entry.value,
          };
        }
      }

      requests.add(
        RecordedHttpRequest(
          method: request.method,
          uri: request.url,
          headers: Map<String, String>.from(request.headers),
          bodyJson: bodyJson,
        ),
      );

      return _dispatch(request.method, request.url, request.headers, bodyJson);
    });
  }

  http.Response _json(
    int statusCode,
    Object payload, {
    Map<String, String>? headers,
  }) {
    return http.Response(
      jsonEncode(payload),
      statusCode,
      headers: <String, String>{
        'content-type': 'application/json; charset=utf-8',
        ...?headers,
      },
    );
  }

  http.Response _error(int statusCode, String code, String message) {
    return _json(statusCode, <String, Object?>{
      'error': <String, Object?>{'code': code, 'message': message},
    });
  }

  _UserRecord? _authenticateHeader(Map<String, String> headers) {
    final authHeader = headers['authorization'] ?? headers['Authorization'];
    if (authHeader == null || !authHeader.startsWith('Bearer ')) {
      return null;
    }
    final token = authHeader.substring('Bearer '.length).trim();
    if (_expiredOnceAccessTokens.contains(token)) {
      return null;
    }
    final userId = _userIdByAccessToken[token];
    if (userId == null) {
      return null;
    }
    return _usersById[userId];
  }

  bool _wasTokenExpired(Map<String, String> headers) {
    final authHeader = headers['authorization'] ?? headers['Authorization'];
    if (authHeader == null || !authHeader.startsWith('Bearer ')) {
      return false;
    }
    final token = authHeader.substring('Bearer '.length).trim();
    return _expiredOnceAccessTokens.contains(token);
  }

  ({String accessToken, String refreshToken, int expiresIn}) _issueTokensFor(
    String userId,
  ) {
    final seq = ++_tokenCounter;
    final access = 'access-$userId-$seq';
    final refresh = 'refresh-$userId-$seq';
    _userIdByAccessToken[access] = userId;
    _userIdByRefreshToken[refresh] = userId;
    return (accessToken: access, refreshToken: refresh, expiresIn: 900);
  }

  OrderPricing _computePricing(List<Object?> rawItems) {
    final catalogProducts = _products
        .map((Map<String, Object?> p) => ProductItem.fromJson(p))
        .toList(growable: false);
    final catalogBundles = _bundles
        .map((Map<String, Object?> b) => BundleItem.fromJson(b))
        .toList(growable: false);
    final cart = <String, int>{};
    for (final raw in rawItems) {
      final map = asJsonMap(raw);
      final id = asString(map['productId']);
      final qty = asInt(map['quantity'], 1);
      if (id.isNotEmpty && qty > 0) {
        cart[id] = (cart[id] ?? 0) + qty;
      }
    }
    return calculateLocalPricing(
      cart: cart,
      products: catalogProducts,
      bundles: catalogBundles,
    );
  }

  Map<String, Object?> _pricingToJson(OrderPricing pricing) => <String, Object?>{
    'regularItems': pricing.regularItems
        .map(
          (PricedRegularItem r) => <String, Object?>{
            'productId': r.productId,
            'slug': r.slug,
            'nameKey': r.nameKey,
            'quantity': r.quantity,
            'unitPriceMinor': r.unitPriceMinor,
            'unitPrice': r.unitPrice,
            'lineTotalMinor': r.lineTotalMinor,
            'lineTotal': r.lineTotal,
          },
        )
        .toList(growable: false),
    'appliedBundles': pricing.appliedBundles
        .map(
          (PricedBundleDiscount d) => <String, Object?>{
            'bundleId': d.bundleId,
            'slug': d.slug,
            'nameKey': d.nameKey,
            'discountPercent': d.discountPercent,
            'qualifyingSets': d.qualifyingSets,
            'singleSetDiscountMinor': d.singleSetDiscountMinor,
            'totalDiscountMinor': d.totalDiscountMinor,
            'totalDiscount': d.totalDiscount,
          },
        )
        .toList(growable: false),
    'subtotalMinor': pricing.subtotalMinor,
    'subtotal': pricing.subtotal,
    'discountMinor': pricing.discountMinor,
    'discount': pricing.discount,
    'totalAmountMinor': pricing.totalAmountMinor,
    'totalAmount': pricing.totalAmount,
  };

  Future<http.Response> _dispatch(
    String method,
    Uri uri,
    Map<String, String> headers,
    Map<String, Object?>? body,
  ) async {
    final path = uri.path;

    // Public bootstrap
    if (method == 'GET' && path == '/api/v1/bootstrap') {
      final ifNoneMatch = headers['if-none-match'] ?? headers['If-None-Match'];
      if (ifNoneMatch != null && ifNoneMatch == currentEtag) {
        return http.Response(
          '',
          304,
          headers: <String, String>{'etag': currentEtag},
        );
      }
      return _json(
        200,
        <String, Object?>{
          'categories': _categories,
          'products': _products,
          'bundles': _bundles,
          'translations': _translations,
          'settings': <String, Object?>{
            'canteenOpen': canteenOpen,
            'paymentMethods': _paymentMethods,
            'currencySymbol': 'EGP',
            'currencySymbolAr': 'ج.م',
            'catalogVersion': _catalogVersion,
          },
        },
        headers: <String, String>{'etag': currentEtag},
      );
    }

    // Auth login
    if (method == 'POST' && path == '/api/v1/auth/login') {
      final email = asString(body?['email']).trim().toLowerCase();
      final password = asString(body?['password']);
      final match = _usersById.values
          .where((_UserRecord u) => u.email == email && u.password == password)
          .firstOrNull;
      if (match == null) {
        return _error(401, 'INVALID_CREDENTIALS', 'Invalid credentials.');
      }
      final issued = _issueTokensFor(match.id);
      return _json(200, <String, Object?>{
        'user': match.toProfileJson(),
        'tokens': <String, Object?>{
          'accessToken': issued.accessToken,
          'refreshToken': issued.refreshToken,
          'expiresIn': issued.expiresIn,
        },
      });
    }

    // Auth register
    if (method == 'POST' && path == '/api/v1/auth/register') {
      final email = asString(body?['email']).trim().toLowerCase();
      final password = asString(body?['password']);
      final profilePic = asString(body?['profilePic'], 'pic2');
      if (password.length < 8) {
        return _error(
          400,
          'VALIDATION_ERROR',
          'Password must be at least 8 characters.',
        );
      }
      if (_usersById.values.any((_UserRecord u) => u.email == email)) {
        return _error(409, 'EMAIL_ALREADY_EXISTS', 'Email already exists.');
      }
      final id = 'user-${_usersById.length + 1}';
      final created = _UserRecord(
        id: id,
        email: email,
        password: password,
        role: 'student',
        profilePic: profilePic,
        balanceMinor: 0,
        orderCount: 0,
        totalSpentMinor: 0,
      );
      _usersById[id] = created;
      final issued = _issueTokensFor(id);
      return _json(201, <String, Object?>{
        'user': created.toProfileJson(),
        'tokens': <String, Object?>{
          'accessToken': issued.accessToken,
          'refreshToken': issued.refreshToken,
          'expiresIn': issued.expiresIn,
        },
      });
    }

    // Auth refresh
    if (method == 'POST' && path == '/api/v1/auth/refresh') {
      final refreshToken = asString(body?['refreshToken']).trim();
      if (_usedRefreshTokens.contains(refreshToken)) {
        return _error(
          401,
          'REFRESH_TOKEN_REUSED',
          'Refresh token reuse detected.',
        );
      }
      final userId = _userIdByRefreshToken.remove(refreshToken);
      if (userId == null) {
        return _error(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token.');
      }
      _usedRefreshTokens.add(refreshToken);
      final user = _usersById[userId]!;
      final issued = _issueTokensFor(userId);
      return _json(200, <String, Object?>{
        'user': user.toProfileJson(),
        'tokens': <String, Object?>{
          'accessToken': issued.accessToken,
          'refreshToken': issued.refreshToken,
          'expiresIn': issued.expiresIn,
        },
      });
    }

    if (method == 'POST' && path == '/api/v1/auth/logout') {
      final refresh = asString(body?['refreshToken']).trim();
      if (refresh.isNotEmpty) {
        _userIdByRefreshToken.remove(refresh);
        _usedRefreshTokens.add(refresh);
      }
      return _json(200, <String, Object?>{'revokedCount': 1});
    }

    // Pricing quote
    if (method == 'POST' && path == '/api/v1/orders/quote') {
      final items = asJsonList(body?['items']);
      final pricing = _computePricing(items);
      return _json(200, <String, Object?>{'quote': _pricingToJson(pricing)});
    }

    // Push tokens
    if ((method == 'POST' || method == 'DELETE') &&
        path == '/api/v1/push-tokens') {
      return _json(200, <String, Object?>{'ok': true});
    }

    // Create order (supports optional auth or wallet auth)
    if (method == 'POST' && path == '/api/v1/orders') {
      if (_wasTokenExpired(headers)) {
        return _error(401, 'TOKEN_EXPIRED', 'Token expired.');
      }
      final actor = _authenticateHeader(headers);
      if (!canteenOpen) {
        return _error(409, 'CANTEEN_CLOSED', 'Canteen is currently closed.');
      }
      final idempotencyKey =
          (headers['idempotency-key'] ?? headers['Idempotency-Key'] ?? '')
              .trim();
      final bodyHash = jsonEncode(body ?? const <String, Object?>{});
      if (idempotencyKey.isNotEmpty &&
          _orderIdempotency.containsKey(idempotencyKey)) {
        final prev = _orderIdempotency[idempotencyKey]!;
        if (prev.bodyHash != bodyHash) {
          return _error(
            409,
            'IDEMPOTENCY_KEY_CONFLICT',
            'Idempotency key reused with different payload.',
          );
        }
        return _json(201, prev.response);
      }

      final paymentMethod = asString(body?['paymentMethod'], 'cash');
      if (paymentMethod == 'wallet' && actor == null) {
        return _error(
          401,
          'WALLET_AUTH_REQUIRED',
          'Sign in required for wallet payment.',
        );
      }

      final rawItems = asJsonList(body?['items']);
      final pricing = _computePricing(rawItems);
      for (final r in pricing.regularItems) {
        final prod = _products.firstWhere(
          (Map<String, Object?> p) => p['id'] == r.productId,
        );
        if (!asBool(prod['isUnlimited']) && asInt(prod['quantity']) < r.quantity) {
          return _error(409, 'INSUFFICIENT_STOCK', 'Insufficient stock.');
        }
      }
      if (paymentMethod == 'wallet' &&
          actor != null &&
          actor.balanceMinor < pricing.totalAmountMinor) {
        return _error(409, 'INSUFFICIENT_BALANCE', 'Insufficient balance.');
      }

      for (final r in pricing.regularItems) {
        final idx = _products.indexWhere(
          (Map<String, Object?> p) => p['id'] == r.productId,
        );
        if (idx != -1 && !asBool(_products[idx]['isUnlimited'])) {
          _products[idx]['quantity'] = asInt(_products[idx]['quantity']) - r.quantity;
        }
      }

      final seq = ++_orderSequence;
      final orderId = 'ord-$seq';
      final orderNumber = 'ORD-261216-${seq.toString().padLeft(3, '0')}';

      if (paymentMethod == 'wallet' && actor != null) {
        actor.balanceMinor -= pricing.totalAmountMinor;
        actor.orderCount += 1;
        actor.totalSpentMinor += pricing.totalAmountMinor;
        _walletTransactions.insert(0, <String, Object?>{
          'id': 'wtx-${++_txCounter}',
          'userId': actor.id,
          'userEmail': actor.email,
          'orderId': orderId,
          'actorUserId': actor.id,
          'deltaMinor': -pricing.totalAmountMinor,
          'delta': -fromMinorUnits(pricing.totalAmountMinor),
          'balanceAfterMinor': actor.balanceMinor,
          'balanceAfter': fromMinorUnits(actor.balanceMinor),
          'reason': 'Order $orderNumber',
          'actorType': 'order_payment',
          'createdAt': '2026-12-16T09:00:00.000Z',
        });
      }

      final orderJson = <String, Object?>{
        'id': orderId,
        'orderNumber': orderNumber,
        'pickupSequence': seq,
        'businessDate': '2026-12-16',
        'userId': actor?.id,
        'userEmail': actor?.email,
        'userProfilePic': actor?.profilePic,
        'subtotalMinor': pricing.subtotalMinor,
        'subtotal': pricing.subtotal,
        'discountMinor': pricing.discountMinor,
        'discount': pricing.discount,
        'totalAmountMinor': pricing.totalAmountMinor,
        'totalAmount': pricing.totalAmount,
        'status': 'pending',
        'paymentMethod': paymentMethod,
        'readyNotifiedAt': null,
        'cancelledAt': null,
        'cancelledBy': null,
        'cancelReason': null,
        'createdAt': '2026-12-16T09:00:00.000Z',
        'updatedAt': '2026-12-16T09:00:00.000Z',
        'items': <Map<String, Object?>>[
          for (var i = 0; i < pricing.regularItems.length; i++)
            <String, Object?>{
              'id': 'oi-$seq-$i',
              'productId': pricing.regularItems[i].productId,
              'bundleId': null,
              'productSlug': pricing.regularItems[i].slug,
              'nameKey': pricing.regularItems[i].nameKey,
              'quantity': pricing.regularItems[i].quantity,
              'unitPriceMinor': pricing.regularItems[i].unitPriceMinor,
              'unitPrice': pricing.regularItems[i].unitPrice,
              'isDiscount': false,
            },
          for (var i = 0; i < pricing.appliedBundles.length; i++)
            <String, Object?>{
              'id': 'oid-$seq-$i',
              'productId': null,
              'bundleId': pricing.appliedBundles[i].bundleId,
              'productSlug': pricing.appliedBundles[i].slug,
              'nameKey': pricing.appliedBundles[i].nameKey,
              'quantity': pricing.appliedBundles[i].qualifyingSets,
              'unitPriceMinor': -pricing.appliedBundles[i].singleSetDiscountMinor,
              'unitPrice': -fromMinorUnits(
                pricing.appliedBundles[i].singleSetDiscountMinor,
              ),
              'isDiscount': true,
            },
        ],
      };
      _orders.insert(0, orderJson);
      final payload = <String, Object?>{
        'order': orderJson,
        'pricing': _pricingToJson(pricing),
        'walletBalanceMinor': actor?.balanceMinor,
        'walletBalance': actor != null ? fromMinorUnits(actor.balanceMinor) : null,
      };
      if (idempotencyKey.isNotEmpty) {
        _orderIdempotency[idempotencyKey] = (
          bodyHash: bodyHash,
          response: payload,
        );
      }
      return _json(201, payload);
    }

    // Authenticated user routes
    if (_wasTokenExpired(headers)) {
      return _error(401, 'TOKEN_EXPIRED', 'Access token expired.');
    }
    final user = _authenticateHeader(headers);
    if (user == null) {
      return _error(401, 'UNAUTHORIZED', 'Authentication required.');
    }

    if (method == 'GET' && path == '/api/v1/auth/me') {
      return _json(200, <String, Object?>{'user': user.toProfileJson()});
    }

    if (method == 'PATCH' && path == '/api/v1/auth/me') {
      var revoked = 0;
      final pic = asNullableString(body?['profilePic']);
      if (pic != null) {
        user.profilePic = pic;
      }
      final newPwd = asNullableString(body?['newPassword']);
      if (newPwd != null && newPwd.isNotEmpty) {
        if (asString(body?['currentPassword']) != user.password) {
          return _error(401, 'INVALID_CREDENTIALS', 'Current password wrong.');
        }
        user.password = newPwd;
        revoked = 1;
      }
      return _json(200, <String, Object?>{
        'user': user.toProfileJson(),
        'revokedSessionsCount': revoked,
      });
    }

    if (method == 'GET' && path == '/api/v1/wallet/me') {
      return _json(200, <String, Object?>{
        'wallet': <String, Object?>{
          'userId': user.id,
          'email': user.email,
          'balanceMinor': user.balanceMinor,
          'balance': fromMinorUnits(user.balanceMinor),
          'updatedAt': '2026-12-16T09:00:00.000Z',
        },
      });
    }

    if (method == 'GET' && path == '/api/v1/wallet/me/transactions') {
      final limit = int.tryParse(uri.queryParameters['limit'] ?? '') ?? 20;
      final cursor = uri.queryParameters['cursor'];
      final mine = _walletTransactions
          .where((Map<String, Object?> t) => t['userId'] == user.id)
          .toList(growable: false);
      var start = 0;
      if (cursor != null && cursor.isNotEmpty) {
        final idx = mine.indexWhere((Map<String, Object?> t) => t['id'] == cursor);
        if (idx != -1) {
          start = idx + 1;
        }
      }
      final slice = mine.skip(start).take(limit).toList(growable: false);
      final hasMore = start + slice.length < mine.length;
      final nextCursor = hasMore && slice.isNotEmpty ? asString(slice.last['id']) : null;
      return _json(200, <String, Object?>{
        'data': slice,
        'meta': <String, Object?>{
          'limit': limit,
          'nextCursor': nextCursor,
          'hasMore': hasMore,
        },
      });
    }

    if (method == 'GET' && path == '/api/v1/orders/me') {
      final limit = int.tryParse(uri.queryParameters['limit'] ?? '') ?? 20;
      final cursor = uri.queryParameters['cursor'];
      final mine = _orders
          .where((Map<String, Object?> o) => o['userId'] == user.id)
          .toList(growable: false);
      var start = 0;
      if (cursor != null && cursor.isNotEmpty) {
        final idx = mine.indexWhere((Map<String, Object?> o) => o['id'] == cursor);
        if (idx != -1) start = idx + 1;
      }
      final slice = mine.skip(start).take(limit).toList(growable: false);
      final hasMore = start + slice.length < mine.length;
      return _json(200, <String, Object?>{
        'data': slice,
        'meta': <String, Object?>{
          'limit': limit,
          'nextCursor': hasMore && slice.isNotEmpty ? slice.last['id'] : null,
          'hasMore': hasMore,
        },
      });
    }

    if (method == 'POST' &&
        path.startsWith('/api/v1/orders/') &&
        path.endsWith('/cancel')) {
      final orderId = path.split('/')[4];
      final idx = _orders.indexWhere(
        (Map<String, Object?> o) => o['id'] == orderId,
      );
      if (idx == -1) {
        return _error(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }
      final order = _orders[idx];
      if (user.role == 'student' && order['status'] != 'pending') {
        return _error(
          409,
          'CANNOT_CANCEL_PREPARING_ORDER',
          'Cannot cancel preparing order.',
        );
      }
      order['status'] = 'cancelled';
      order['cancelledAt'] = '2026-12-16T09:05:00.000Z';
      order['cancelledBy'] = user.id;
      order['cancelReason'] = asNullableString(body?['reason']);
      if (order['paymentMethod'] == 'wallet' && order['userId'] != null) {
        final owner = _usersById[asString(order['userId'])];
        if (owner != null) {
          final refundMinor = asInt(order['totalAmountMinor']);
          owner.balanceMinor += refundMinor;
          _walletTransactions.insert(0, <String, Object?>{
            'id': 'wtx-${++_txCounter}',
            'userId': owner.id,
            'userEmail': owner.email,
            'orderId': orderId,
            'actorUserId': user.id,
            'deltaMinor': refundMinor,
            'delta': fromMinorUnits(refundMinor),
            'balanceAfterMinor': owner.balanceMinor,
            'balanceAfter': fromMinorUnits(owner.balanceMinor),
            'reason': 'Refund for #${order['orderNumber']}',
            'actorType': 'order_refund',
            'createdAt': '2026-12-16T09:05:00.000Z',
          });
        }
      }
      return _json(200, <String, Object?>{'order': order});
    }

    // Operator (staff + admin) KDS endpoints
    if (method == 'GET' && path == '/api/v1/admin/orders') {
      if (user.role != 'staff' && user.role != 'admin') {
        return _error(403, 'FORBIDDEN', 'Staff or admin required.');
      }
      final status = uri.queryParameters['status'];
      final q = (uri.queryParameters['q'] ?? '').trim().toLowerCase();
      final date = (uri.queryParameters['date'] ?? '').trim();
      final filtered = _orders
          .where((Map<String, Object?> o) {
            if (status != null && o['status'] != status) return false;
            if (date.isNotEmpty && o['businessDate'] != date) return false;
            if (q.isNotEmpty) {
              final numStr = asString(o['orderNumber']).toLowerCase();
              final emailStr = asString(o['userEmail']).toLowerCase();
              if (!numStr.contains(q) && !emailStr.contains(q)) return false;
            }
            return true;
          })
          .toList(growable: false);
      return _json(200, <String, Object?>{
        'data': filtered,
        'meta': <String, Object?>{
          'limit': 30,
          'nextCursor': null,
          'hasMore': false,
        },
      });
    }

    if (method == 'PATCH' &&
        path.startsWith('/api/v1/admin/orders/') &&
        path.endsWith('/status')) {
      if (user.role != 'staff' && user.role != 'admin') {
        return _error(403, 'FORBIDDEN', 'Staff or admin required.');
      }
      final orderId = path.split('/')[5];
      final idx = _orders.indexWhere(
        (Map<String, Object?> o) => o['id'] == orderId,
      );
      if (idx == -1) {
        return _error(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }
      final nextStatus = asString(body?['status']);
      _orders[idx]['status'] = nextStatus;
      if (nextStatus == 'ready' && _orders[idx]['readyNotifiedAt'] == null) {
        _orders[idx]['readyNotifiedAt'] = '2026-12-16T09:10:00.000Z';
      } else if (nextStatus == 'cancelled') {
        _orders[idx]['cancelReason'] = asNullableString(body?['cancelReason']);
      }
      return _json(200, <String, Object?>{'order': _orders[idx]});
    }

    // Admin-only routes
    if (path.startsWith('/api/v1/admin/') && user.role != 'admin') {
      return _error(403, 'FORBIDDEN', 'Admin role required.');
    }

    if (method == 'GET' && path == '/api/v1/admin/wallets') {
      final q = (uri.queryParameters['q'] ?? '').trim().toLowerCase();
      final students = _usersById.values
          .where((_UserRecord u) => u.role == 'student')
          .where(
            (_UserRecord u) =>
                q.isEmpty || u.email.toLowerCase().contains(q),
          )
          .toList(growable: false);
      return _json(200, <String, Object?>{
        'users': students
            .map((_UserRecord u) => u.toAdminSummaryJson())
            .toList(growable: false),
        'recentTransactions': _walletTransactions,
        'totalUsers': students.length,
        'totalAccounts': students.length,
        'limit': 20,
        'offset': 0,
        'hasMore': false,
        'query': q,
      });
    }

    if (method == 'POST' &&
        path.startsWith('/api/v1/admin/wallets/') &&
        path.endsWith('/adjust')) {
      final idempotencyKey =
          (headers['idempotency-key'] ?? headers['Idempotency-Key'] ?? '')
              .trim();
      final bodyHash = jsonEncode(body ?? const <String, Object?>{});
      if (idempotencyKey.isNotEmpty &&
          _walletIdempotency.containsKey(idempotencyKey)) {
        final prev = _walletIdempotency[idempotencyKey]!;
        if (prev.bodyHash != bodyHash) {
          return _error(409, 'IDEMPOTENCY_KEY_CONFLICT', 'Key conflict.');
        }
        return _json(200, prev.response);
      }

      final targetUserId = path.split('/')[5];
      final target = _usersById[targetUserId];
      if (target == null) {
        return _error(404, 'USER_NOT_FOUND', 'User not found.');
      }
      final mode = asString(body?['mode'], 'credit');
      final amountMinor = asInt(body?['amountMinor']);
      final reason = asString(body?['reason'], 'Adjustment');
      final before = target.balanceMinor;
      late int after;
      if (mode == 'credit') {
        after = before + amountMinor;
      } else if (mode == 'deduct') {
        if (before < amountMinor) {
          return _error(409, 'INSUFFICIENT_BALANCE', 'Cannot go negative.');
        }
        after = before - amountMinor;
      } else {
        after = amountMinor;
      }
      target.balanceMinor = after;
      final tx = <String, Object?>{
        'id': 'wtx-${++_txCounter}',
        'userId': target.id,
        'userEmail': target.email,
        'orderId': null,
        'actorUserId': user.id,
        'deltaMinor': after - before,
        'delta': fromMinorUnits(after - before),
        'balanceAfterMinor': after,
        'balanceAfter': fromMinorUnits(after),
        'reason': reason,
        'actorType': mode == 'deduct' ? 'admin_deduct' : 'admin_credit',
        'createdAt': '2026-12-16T09:10:00.000Z',
      };
      _walletTransactions.insert(0, tx);
      final resp = <String, Object?>{
        'user': target.toAdminSummaryJson(),
        'transaction': tx,
      };
      if (idempotencyKey.isNotEmpty) {
        _walletIdempotency[idempotencyKey] = (
          bodyHash: bodyHash,
          response: resp,
        );
      }
      return _json(200, resp);
    }

    if (method == 'GET' && path == '/api/v1/admin/analytics') {
      return _json(200, <String, Object?>{
        'totalRevenueMinor': 4000,
        'totalRevenue': 40.0,
        'totalOrders': 2,
        'avgOrderValueMinor': 2000,
        'avgOrderValue': 20.0,
        'itemSalesRanking': <Map<String, Object?>>[
          <String, Object?>{
            'id': 'prod-burger',
            'slug': 'classic-burger',
            'nameKey': 'item_burger',
            'imageUrl': '',
            'count': 1,
            'revenueMinor': 2500,
            'revenue': 25.0,
            'quantity': 10,
            'isUnlimited': false,
          },
        ],
        'lowStockProducts': <Map<String, Object?>>[
          <String, Object?>{
            'id': 'prod-wrap',
            'slug': 'turkey-wrap',
            'nameKey': 'item_wrap',
            'imageUrl': '',
            'count': 0,
            'revenueMinor': 0,
            'revenue': 0.0,
            'quantity': 4,
            'isUnlimited': false,
          },
        ],
        'dailyOrders': <String, int>{'15': 1, '16': 1},
        'dailyRevenueMinor': <String, int>{'15': 1500, '16': 2500},
        'dailyRevenue': <String, double>{'15': 15.0, '16': 25.0},
        'ordersByStatus': <String, int>{
          'pending': 1,
          'preparing': 0,
          'ready': 0,
          'delivered': 1,
          'cancelled': 0,
        },
        'revenueByPaymentMethod': <String, Object?>{
          'cash': <String, Object?>{'count': 1, 'revenueMinor': 1500, 'revenue': 15.0},
          'card': <String, Object?>{'count': 0, 'revenueMinor': 0, 'revenue': 0.0},
          'wallet': <String, Object?>{'count': 1, 'revenueMinor': 2500, 'revenue': 25.0},
        },
        'selectedMonth': 12,
        'selectedYear': 2026,
        'availableYears': <int>[2026],
      });
    }

    if (method == 'PATCH' && path == '/api/v1/admin/settings') {
      if (body != null && body.containsKey('canteenOpen')) {
        canteenOpen = asBool(body['canteenOpen'], true);
      }
      _catalogVersion += 1;
      return _json(200, <String, Object?>{
        'settings': <String, Object?>{
          'canteenOpen': canteenOpen,
          'paymentMethods': _paymentMethods,
          'currencySymbol': 'EGP',
          'currencySymbolAr': 'ج.م',
          'catalogVersion': _catalogVersion,
        },
      });
    }

    if (method == 'GET' && path == '/api/v1/admin/config/export') {
      return _json(200, <String, Object?>{
        'categories': _categories,
        'products': _products,
        'bundles': _bundles,
        'translations': _translations,
      });
    }

    if (method == 'POST' && path == '/api/v1/admin/config/import') {
      final dryRun = asBool(body?['dryRun'], true);
      if (!dryRun) {
        _catalogVersion += 1;
      }
      return _json(200, <String, Object?>{
        'dryRun': dryRun,
        'applied': !dryRun,
        'summary': <String, int>{
          'categories': asJsonList(body?['categories']).length,
          'products': asJsonList(body?['products']).length,
          'bundles': asJsonList(body?['bundles']).length,
          'translations': asJsonList(body?['translations']).length,
        },
        'catalogVersion': _catalogVersion,
      });
    }

    return _error(404, 'NOT_FOUND', 'Route not mocked: $method $path');
  }
}

class FakeWebSocketSink implements WebSocketSink {
  FakeWebSocketSink(this.sentFrames);

  final List<Map<String, Object?>> sentFrames;
  final Completer<void> _doneCompleter = Completer<void>();
  bool isClosed = false;

  @override
  void add(Object? data) {
    if (isClosed) return;
    if (data is String) {
      final decoded = jsonDecode(data);
      if (decoded is Map<Object?, Object?>) {
        sentFrames.add(<String, Object?>{
          for (final MapEntry<Object?, Object?> e in decoded.entries)
            if (e.key != null) e.key.toString(): e.value,
        });
      }
    }
  }

  @override
  void addError(Object error, [StackTrace? stackTrace]) {}

  @override
  Future<void> addStream(Stream<Object?> stream) async {
    await for (final Object? item in stream) {
      add(item);
    }
  }

  @override
  Future<void> close([int? closeCode, String? closeReason]) async {
    isClosed = true;
    if (!_doneCompleter.isCompleted) {
      _doneCompleter.complete();
    }
  }

  @override
  Future<void> get done => _doneCompleter.future;
}

class FakeWebSocketChannel implements WebSocketChannel {
  FakeWebSocketChannel()
    : _inbound = StreamController<Object?>.broadcast(),
      sentFrames = <Map<String, Object?>>[] {
    _sink = FakeWebSocketSink(sentFrames);
  }

  final StreamController<Object?> _inbound;
  final List<Map<String, Object?>> sentFrames;
  late final FakeWebSocketSink _sink;
  final Completer<void> _readyCompleter = Completer<void>()..complete();

  void pushServerFrame(Map<String, Object?> frame) {
    if (!_inbound.isClosed) {
      _inbound.add(jsonEncode(frame));
    }
  }

  Future<void> dispose() async {
    await _sink.close();
    if (!_inbound.isClosed) {
      await _inbound.close();
    }
  }

  @override
  Stream<Object?> get stream => _inbound.stream;

  @override
  WebSocketSink get sink => _sink;

  @override
  Future<void> get ready => _readyCompleter.future;

  @override
  int? get closeCode => _sink.isClosed ? 1000 : null;

  @override
  String? get closeReason => null;

  @override
  String? get protocol => null;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

Future<ProviderContainer> createTestContainer({
  MockCanteenBackend? backend,
  AuthTokens? initialTokens,
  Map<String, Object> initialPrefs = const <String, Object>{},
  bool enableRealtimeAutoStart = false,
  EvaRealtimeClient? realtimeOverride,
}) async {
  SharedPreferences.setMockInitialValues(initialPrefs);
  final prefs = await SharedPreferences.getInstance();
  final resolvedBackend = backend ?? MockCanteenBackend();
  final storage = MemoryTokenStorage(initialTokens: initialTokens);
  final mockHttp = resolvedBackend.createHttpClient();

  final container = ProviderContainer(
    overrides: [
      sharedPrefsProvider.overrideWithValue(prefs),
      tokenStorageProvider.overrideWithValue(storage),
      httpClientProvider.overrideWithValue(mockHttp),
      realtimeAutoStartProvider.overrideWithValue(enableRealtimeAutoStart),
      if (realtimeOverride != null)
        realtimeClientProvider.overrideWithValue(realtimeOverride),
    ],
  );
  return container;
}

Future<void> waitForAuthHydration(ProviderContainer container) async {
  container.read(authProvider);
  for (var i = 0; i < 40; i++) {
    if (!container.read(authProvider).isHydrating) {
      return;
    }
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
}

Future<({
  MockCanteenBackend backend,
  MemoryTokenStorage tokenStorage,
})> pumpEvaApp(
  WidgetTester tester, {
  MockCanteenBackend? backend,
  AuthTokens? initialTokens,
  Map<String, Object> initialPrefs = const <String, Object>{},
  Size viewport = const Size(430, 900),
}) async {
  tester.view.physicalSize = viewport;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  SharedPreferences.setMockInitialValues(initialPrefs);
  final prefs = await SharedPreferences.getInstance();
  final resolvedBackend = backend ?? MockCanteenBackend();
  final tokenStorage = MemoryTokenStorage(initialTokens: initialTokens);
  final mockHttp = resolvedBackend.createHttpClient();

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        sharedPrefsProvider.overrideWithValue(prefs),
        tokenStorageProvider.overrideWithValue(tokenStorage),
        httpClientProvider.overrideWithValue(mockHttp),
        realtimeAutoStartProvider.overrideWithValue(false),
      ],
      child: const EvaCanteenApp(forceShowSplashInTests: false),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 250));
  await tester.pump(const Duration(milliseconds: 250));
  return (backend: resolvedBackend, tokenStorage: tokenStorage);
}

Future<void> pumpFrames(WidgetTester tester, {int count = 6}) async {
  for (var i = 0; i < count; i++) {
    await tester.pump(const Duration(milliseconds: 120));
  }
}
