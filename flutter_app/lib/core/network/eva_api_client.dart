import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';

import '../models/domain_models.dart';
import '../storage/token_storage.dart';
import 'api_error.dart';
import 'server_config.dart';

enum _AuthRequirement { none, optional, required }

class BootstrapFetchResult {
  const BootstrapFetchResult({
    required this.notModified,
    this.data,
    this.etag,
  });

  final bool notModified;
  final BootstrapData? data;
  final String? etag;
}

class EvaApiClient {
  EvaApiClient({
    required this._getServerConfig,
    required this._tokenStorage,
    http.Client? httpClient,
    this._requestTimeout = const Duration(seconds: 20),
  }) : _httpClient = httpClient ?? http.Client(),
       _ownsHttpClient = httpClient == null;

  final ServerOriginConfig Function() _getServerConfig;
  final TokenStorage _tokenStorage;
  final http.Client _httpClient;
  final bool _ownsHttpClient;
  final Duration _requestTimeout;

  final StreamController<AuthTokens> _tokenRefreshedController =
      StreamController<AuthTokens>.broadcast();
  final StreamController<void> _sessionExpiredController =
      StreamController<void>.broadcast();
  final StreamController<void> _tokensClearedController =
      StreamController<void>.broadcast();

  AuthTokens? _cachedTokens;
  bool _tokensHydrated = false;
  Future<AuthTokens?>? _inFlightRefresh;
  bool _disposed = false;

  Stream<AuthTokens> get onTokenRefreshed => _tokenRefreshedController.stream;
  Stream<void> get onSessionExpired => _sessionExpiredController.stream;
  Stream<void> get onTokensCleared => _tokensClearedController.stream;

  ServerOriginConfig get serverConfig => _getServerConfig();

  Future<AuthTokens?> getCurrentTokens() async {
    if (!_tokensHydrated) {
      _cachedTokens = await _tokenStorage.readTokens();
      _tokensHydrated = true;
    }
    return _cachedTokens;
  }

  Future<void> setTokens(AuthTokens? tokens) async {
    _tokensHydrated = true;
    _cachedTokens = tokens;
    if (tokens == null) {
      await clearTokens();
    } else {
      await _tokenStorage.writeTokens(tokens);
      if (!_disposed && !_tokenRefreshedController.isClosed) {
        _tokenRefreshedController.add(tokens);
      }
    }
  }

  Future<void> clearTokens({bool notifyExpired = false}) async {
    _tokensHydrated = true;
    _cachedTokens = null;
    await _tokenStorage.clearTokens();
    if (!_disposed && !_tokensClearedController.isClosed) {
      _tokensClearedController.add(null);
    }
    if (notifyExpired && !_disposed && !_sessionExpiredController.isClosed) {
      _sessionExpiredController.add(null);
    }
  }

  /// Single-flight refresh lock/queue. Concurrent 401 responses share a single
  /// `POST /api/v1/auth/refresh` call so one-time refresh token rotation does
  /// not trigger backend family reuse revocation.
  Future<AuthTokens?> refreshTokensSingleFlight({String? failedAccessToken}) {
    final existing = _inFlightRefresh;
    if (existing != null) {
      return existing;
    }

    final future = _performRefresh(failedAccessToken: failedAccessToken);
    _inFlightRefresh = future;
    return future.whenComplete(() {
      if (identical(_inFlightRefresh, future)) {
        _inFlightRefresh = null;
      }
    });
  }

  Future<AuthTokens?> _performRefresh({String? failedAccessToken}) async {
    final current = await getCurrentTokens();
    if (current == null || current.refreshToken.isEmpty) {
      return null;
    }

    // If another request already finished rotating while we were queued behind
    // it (before our response returned 401), adopt the fresh token directly.
    if (failedAccessToken != null && current.accessToken != failedAccessToken) {
      return current;
    }

    try {
      final raw = await _executeJsonRequest(
        method: 'POST',
        path: '/api/v1/auth/refresh',
        body: <String, Object?>{'refreshToken': current.refreshToken},
        authRequirement: _AuthRequirement.none,
      );
      final session = AuthSessionResponse.fromJson(raw);
      await setTokens(session.tokens);
      return session.tokens;
    } on ApiException catch (err) {
      if (err.statusCode == 401 || err.statusCode == 403) {
        await clearTokens(notifyExpired: true);
        return null;
      }
      rethrow;
    }
  }

  // -------------------------------------------------------------------------
  // Auth endpoints
  // -------------------------------------------------------------------------

  Future<AuthSessionResponse> register({
    required String email,
    required String password,
    String profilePic = 'pic2',
  }) async {
    final raw = await _executeJsonRequest(
      method: 'POST',
      path: '/api/v1/auth/register',
      body: <String, Object?>{
        'email': email.trim(),
        'password': password,
        'profilePic': profilePic,
      },
      authRequirement: _AuthRequirement.none,
    );
    final session = AuthSessionResponse.fromJson(raw);
    await setTokens(session.tokens);
    return session;
  }

  Future<AuthSessionResponse> login({
    required String email,
    required String password,
  }) async {
    final raw = await _executeJsonRequest(
      method: 'POST',
      path: '/api/v1/auth/login',
      body: <String, Object?>{
        'email': email.trim(),
        'password': password,
      },
      authRequirement: _AuthRequirement.none,
    );
    final session = AuthSessionResponse.fromJson(raw);
    await setTokens(session.tokens);
    return session;
  }

  Future<void> logout({bool allDevices = false}) async {
    final tokens = await getCurrentTokens();
    try {
      await _executeJsonRequest(
        method: 'POST',
        path: '/api/v1/auth/logout',
        body: <String, Object?>{
          if (tokens != null && tokens.refreshToken.isNotEmpty)
            'refreshToken': tokens.refreshToken,
          'allDevices': allDevices,
        },
        authRequirement: _AuthRequirement.optional,
      );
    } finally {
      await clearTokens();
    }
  }

  Future<UserProfile> getMe() async {
    final raw = await _executeJsonRequest(
      method: 'GET',
      path: '/api/v1/auth/me',
      authRequirement: _AuthRequirement.required,
    );
    return UserProfile.fromJson(asJsonMap(raw['user']));
  }

  Future<UpdateMeResult> updateMe({
    String? profilePic,
    String? currentPassword,
    String? newPassword,
  }) async {
    final tokens = await getCurrentTokens();
    final body = <String, Object?>{
      'profilePic': ?profilePic,
      'currentPassword': ?currentPassword,
      'newPassword': ?newPassword,
      if (newPassword != null &&
          tokens != null &&
          tokens.refreshToken.isNotEmpty)
        'currentRefreshToken': tokens.refreshToken,
    };

    final raw = await _executeJsonRequest(
      method: 'PATCH',
      path: '/api/v1/auth/me',
      body: body,
      authRequirement: _AuthRequirement.required,
    );
    return UpdateMeResult.fromJson(raw);
  }

  // -------------------------------------------------------------------------
  // Catalog & Settings endpoints
  // -------------------------------------------------------------------------

  Future<BootstrapFetchResult> getBootstrap({String? ifNoneMatch}) async {
    final uri = serverConfig.apiUri('/api/v1/bootstrap');
    final headers = <String, String>{
      'accept': 'application/json',
      if (ifNoneMatch != null && ifNoneMatch.isNotEmpty)
        'if-none-match': ifNoneMatch,
    };

    late http.Response response;
    try {
      response = await _httpClient
          .get(uri, headers: headers)
          .timeout(_requestTimeout);
    } on TimeoutException {
      throw const ApiException(
        statusCode: 0,
        code: 'TIMEOUT',
        message: 'Request timed out.',
      );
    } catch (err) {
      throw ApiException(
        statusCode: 0,
        code: 'NETWORK_ERROR',
        message: 'Failed to reach server: $err',
      );
    }

    final responseEtag =
        response.headers['etag'] ?? response.headers['ETag'] ?? ifNoneMatch;

    if (response.statusCode == 304) {
      return BootstrapFetchResult(notModified: true, etag: responseEtag);
    }

    final decoded = _decodeResponseOrThrow(response);
    return BootstrapFetchResult(
      notModified: false,
      data: BootstrapData.fromJson(decoded),
      etag: responseEtag,
    );
  }

  Future<CategoryItem> createCategory({
    required String slug,
    required String nameKey,
    int displayOrder = 0,
    bool isArchive = false,
    String? nameEn,
    String? nameAr,
  }) async {
    final raw = await _executeJsonRequest(
      method: 'POST',
      path: '/api/v1/admin/categories',
      body: <String, Object?>{
        'slug': slug,
        'nameKey': nameKey,
        'displayOrder': displayOrder,
        'isArchive': isArchive,
        if (nameEn != null && nameEn.trim().isNotEmpty)
          'translations': <String, Object?>{
            'en': nameEn.trim(),
            if (nameAr != null && nameAr.trim().isNotEmpty) 'ar': nameAr.trim(),
          },
      },
      authRequirement: _AuthRequirement.required,
    );
    return CategoryItem.fromJson(asJsonMap(raw['category']));
  }

  Future<CategoryItem> updateCategory({
    required String id,
    String? nameKey,
    int? displayOrder,
    bool? isArchive,
    String? nameEn,
    String? nameAr,
  }) async {
    final raw = await _executeJsonRequest(
      method: 'PATCH',
      path: '/api/v1/admin/categories/$id',
      body: <String, Object?>{
        'nameKey': ?nameKey,
        'displayOrder': ?displayOrder,
        'isArchive': ?isArchive,
        if (nameEn != null && nameEn.trim().isNotEmpty)
          'translations': <String, Object?>{
            'en': nameEn.trim(),
            if (nameAr != null && nameAr.trim().isNotEmpty) 'ar': nameAr.trim(),
          },
      },
      authRequirement: _AuthRequirement.required,
    );
    return CategoryItem.fromJson(asJsonMap(raw['category']));
  }

  Future<void> deleteCategory(String id) async {
    await _executeJsonRequest(
      method: 'DELETE',
      path: '/api/v1/admin/categories/$id',
      authRequirement: _AuthRequirement.required,
    );
  }

  Future<List<CategoryItem>> reorderCategories(List<String> categoryIds) async {
    final raw = await _executeJsonRequest(
      method: 'PUT',
      path: '/api/v1/admin/categories/order',
      body: <String, Object?>{'categoryIds': categoryIds},
      authRequirement: _AuthRequirement.required,
    );
    return asJsonList(raw['categories'])
        .map((Object? e) => CategoryItem.fromJson(asJsonMap(e)))
        .toList(growable: false);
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
  }) async {
    final raw = await _executeJsonRequest(
      method: 'POST',
      path: '/api/v1/admin/products',
      body: <String, Object?>{
        'slug': slug,
        'categoryId': ?categoryId,
        'nameKey': nameKey,
        'descriptionKey': descriptionKey,
        'priceMinor': priceMinor,
        'quantity': quantity,
        'isUnlimited': isUnlimited,
        'displayOrder': displayOrder,
        'imageUrl': imageUrl,
        'isArchived': isArchived,
        if (nameEn != null && nameEn.trim().isNotEmpty)
          'translations': <String, Object?>{
            'nameEn': nameEn.trim(),
            if (nameAr != null && nameAr.trim().isNotEmpty)
              'nameAr': nameAr.trim(),
            if (descriptionEn != null) 'descriptionEn': descriptionEn.trim(),
            if (descriptionAr != null) 'descriptionAr': descriptionAr.trim(),
          },
      },
      authRequirement: _AuthRequirement.required,
    );
    return ProductItem.fromJson(asJsonMap(raw['product']));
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
  }) async {
    final body = <String, Object?>{
      if (clearCategoryId)
        'categoryId': null
      else
        'categoryId': ?categoryId,
      'nameKey': ?nameKey,
      'descriptionKey': ?descriptionKey,
      'priceMinor': ?priceMinor,
      'quantity': ?quantity,
      'isUnlimited': ?isUnlimited,
      'displayOrder': ?displayOrder,
      'imageUrl': ?imageUrl,
      'isArchived': ?isArchived,
      if (nameEn != null && nameEn.trim().isNotEmpty)
        'translations': <String, Object?>{
          'nameEn': nameEn.trim(),
          if (nameAr != null && nameAr.trim().isNotEmpty)
            'nameAr': nameAr.trim(),
          if (descriptionEn != null) 'descriptionEn': descriptionEn.trim(),
          if (descriptionAr != null) 'descriptionAr': descriptionAr.trim(),
        },
    };

    final raw = await _executeJsonRequest(
      method: 'PATCH',
      path: '/api/v1/admin/products/$id',
      body: body,
      authRequirement: _AuthRequirement.required,
    );
    return ProductItem.fromJson(asJsonMap(raw['product']));
  }

  Future<void> deleteProduct(String id) async {
    await _executeJsonRequest(
      method: 'DELETE',
      path: '/api/v1/admin/products/$id',
      authRequirement: _AuthRequirement.required,
    );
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
  }) async {
    final raw = await _executeJsonRequest(
      method: 'POST',
      path: '/api/v1/admin/bundles',
      body: <String, Object?>{
        'slug': slug,
        'nameKey': nameKey,
        'descriptionKey': descriptionKey,
        'discountPercent': discountPercent,
        'isSuggestion': isSuggestion,
        'isActive': isActive,
        'displayOrder': displayOrder,
        'items': items,
        if (nameEn != null && nameEn.trim().isNotEmpty)
          'translations': <String, Object?>{
            'nameEn': nameEn.trim(),
            if (nameAr != null && nameAr.trim().isNotEmpty)
              'nameAr': nameAr.trim(),
            if (descriptionEn != null) 'descriptionEn': descriptionEn.trim(),
            if (descriptionAr != null) 'descriptionAr': descriptionAr.trim(),
          },
      },
      authRequirement: _AuthRequirement.required,
    );
    return BundleItem.fromJson(asJsonMap(raw['bundle']));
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
  }) async {
    final raw = await _executeJsonRequest(
      method: 'PATCH',
      path: '/api/v1/admin/bundles/$id',
      body: <String, Object?>{
        'nameKey': ?nameKey,
        'descriptionKey': ?descriptionKey,
        'discountPercent': ?discountPercent,
        'isSuggestion': ?isSuggestion,
        'isActive': ?isActive,
        'displayOrder': ?displayOrder,
        'items': ?items,
        if (nameEn != null && nameEn.trim().isNotEmpty)
          'translations': <String, Object?>{
            'nameEn': nameEn.trim(),
            if (nameAr != null && nameAr.trim().isNotEmpty)
              'nameAr': nameAr.trim(),
            if (descriptionEn != null) 'descriptionEn': descriptionEn.trim(),
            if (descriptionAr != null) 'descriptionAr': descriptionAr.trim(),
          },
      },
      authRequirement: _AuthRequirement.required,
    );
    return BundleItem.fromJson(asJsonMap(raw['bundle']));
  }

  Future<void> deleteBundle(String id) async {
    await _executeJsonRequest(
      method: 'DELETE',
      path: '/api/v1/admin/bundles/$id',
      authRequirement: _AuthRequirement.required,
    );
  }

  Future<CanteenSettings> updateSettings({
    bool? canteenOpen,
    PaymentMethodsConfig? paymentMethods,
    String? currencySymbol,
    String? currencySymbolAr,
  }) async {
    final raw = await _executeJsonRequest(
      method: 'PATCH',
      path: '/api/v1/admin/settings',
      body: <String, Object?>{
        'canteenOpen': ?canteenOpen,
        'paymentMethods': ?paymentMethods?.toJson(),
        'currencySymbol': ?currencySymbol,
        'currencySymbolAr': ?currencySymbolAr,
      },
      authRequirement: _AuthRequirement.required,
    );
    return CanteenSettings.fromJson(asJsonMap(raw['settings']));
  }

  Future<Map<String, Object?>> exportConfig() async {
    return _executeJsonRequest(
      method: 'GET',
      path: '/api/v1/admin/config/export',
      authRequirement: _AuthRequirement.required,
    );
  }

  Future<ConfigImportResult> importConfig({
    required Map<String, Object?> payload,
    required bool dryRun,
  }) async {
    final body = <String, Object?>{
      'dryRun': dryRun,
      'categories': asJsonList(payload['categories']),
      'products': asJsonList(payload['products']),
      'bundles': asJsonList(payload['bundles']),
      'translations': asJsonList(payload['translations']),
    };

    final raw = await _executeJsonRequest(
      method: 'POST',
      path: '/api/v1/admin/config/import',
      body: body,
      authRequirement: _AuthRequirement.required,
    );
    return ConfigImportResult.fromJson(raw);
  }

  // -------------------------------------------------------------------------
  // Orders & Pricing endpoints
  // -------------------------------------------------------------------------

  Future<OrderPricing> quoteOrder(List<OrderLineInput> items) async {
    final raw = await _executeJsonRequest(
      method: 'POST',
      path: '/api/v1/orders/quote',
      body: <String, Object?>{
        'items': items
            .map((OrderLineInput e) => e.toJson())
            .toList(growable: false),
      },
      authRequirement: _AuthRequirement.optional,
    );
    return OrderPricing.fromJson(asJsonMap(raw['quote']));
  }

  Future<CreateOrderResult> createOrder({
    required List<OrderLineInput> items,
    required PaymentMethod paymentMethod,
    required String idempotencyKey,
  }) async {
    final raw = await _executeJsonRequest(
      method: 'POST',
      path: '/api/v1/orders',
      headers: <String, String>{'idempotency-key': idempotencyKey},
      body: <String, Object?>{
        'items': items
            .map((OrderLineInput e) => e.toJson())
            .toList(growable: false),
        'paymentMethod': paymentMethod.apiValue,
      },
      authRequirement: _AuthRequirement.optional,
    );
    return CreateOrderResult.fromJson(raw);
  }

  Future<PaginatedList<OrderModel>> getMyOrders({
    int limit = 20,
    String? cursor,
    OrderStatus? status,
  }) async {
    final query = <String, String>{
      'limit': limit.toString(),
      if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
      if (status != null) 'status': status.apiValue,
    };

    final raw = await _executeJsonRequest(
      method: 'GET',
      path: '/api/v1/orders/me',
      queryParameters: query,
      authRequirement: _AuthRequirement.required,
    );

    final list = asJsonList(raw['data'])
        .map((Object? e) => OrderModel.fromJson(asJsonMap(e)))
        .toList(growable: false);
    final meta = PaginationMeta.fromJson(asJsonMap(raw['meta']));
    return PaginatedList<OrderModel>(data: list, meta: meta);
  }

  Future<OrderModel> cancelOrder(String orderId, {String? reason}) async {
    final raw = await _executeJsonRequest(
      method: 'POST',
      path: '/api/v1/orders/$orderId/cancel',
      body: <String, Object?>{
        if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
      },
      authRequirement: _AuthRequirement.required,
    );
    return OrderModel.fromJson(asJsonMap(raw['order']));
  }

  Future<PaginatedList<OrderModel>> getAdminOrders({
    int limit = 30,
    String? cursor,
    OrderStatus? status,
    String? date,
    String? query,
  }) async {
    final params = <String, String>{
      'limit': limit.toString(),
      if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
      if (status != null) 'status': status.apiValue,
      if (date != null && date.trim().isNotEmpty) 'date': date.trim(),
      if (query != null && query.trim().isNotEmpty) 'q': query.trim(),
    };

    final raw = await _executeJsonRequest(
      method: 'GET',
      path: '/api/v1/admin/orders',
      queryParameters: params,
      authRequirement: _AuthRequirement.required,
    );
    final list = asJsonList(raw['data'])
        .map((Object? e) => OrderModel.fromJson(asJsonMap(e)))
        .toList(growable: false);
    final meta = PaginationMeta.fromJson(asJsonMap(raw['meta']));
    return PaginatedList<OrderModel>(data: list, meta: meta);
  }

  Future<OrderModel> updateOrderStatus({
    required String orderId,
    required OrderStatus status,
    String? cancelReason,
  }) async {
    final raw = await _executeJsonRequest(
      method: 'PATCH',
      path: '/api/v1/admin/orders/$orderId/status',
      body: <String, Object?>{
        'status': status.apiValue,
        if (cancelReason != null && cancelReason.trim().isNotEmpty)
          'cancelReason': cancelReason.trim(),
      },
      authRequirement: _AuthRequirement.required,
    );
    return OrderModel.fromJson(asJsonMap(raw['order']));
  }

  // -------------------------------------------------------------------------
  // Wallet endpoints
  // -------------------------------------------------------------------------

  Future<WalletBalance> getMyWallet() async {
    final raw = await _executeJsonRequest(
      method: 'GET',
      path: '/api/v1/wallet/me',
      authRequirement: _AuthRequirement.required,
    );
    return WalletBalance.fromJson(asJsonMap(raw['wallet']));
  }

  Future<PaginatedList<WalletTransactionItem>> getMyWalletTransactions({
    int limit = 20,
    String? cursor,
  }) async {
    final params = <String, String>{
      'limit': limit.toString(),
      if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
    };
    final raw = await _executeJsonRequest(
      method: 'GET',
      path: '/api/v1/wallet/me/transactions',
      queryParameters: params,
      authRequirement: _AuthRequirement.required,
    );
    final list = asJsonList(raw['data'])
        .map((Object? e) => WalletTransactionItem.fromJson(asJsonMap(e)))
        .toList(growable: false);
    final meta = PaginationMeta.fromJson(asJsonMap(raw['meta']));
    return PaginatedList<WalletTransactionItem>(data: list, meta: meta);
  }

  Future<AdminWalletsPage> getAdminWallets({
    String? query,
    int limit = 20,
    int offset = 0,
    int txLimit = 20,
  }) async {
    final params = <String, String>{
      'limit': limit.toString(),
      'offset': offset.toString(),
      'txLimit': txLimit.toString(),
      if (query != null && query.trim().isNotEmpty) 'q': query.trim(),
    };

    final raw = await _executeJsonRequest(
      method: 'GET',
      path: '/api/v1/admin/wallets',
      queryParameters: params,
      authRequirement: _AuthRequirement.required,
    );
    return AdminWalletsPage.fromJson(raw);
  }

  Future<AdjustWalletResult> adjustWallet({
    required String userId,
    required WalletAdjustMode mode,
    required int amountMinor,
    required String reason,
    required String idempotencyKey,
  }) async {
    final raw = await _executeJsonRequest(
      method: 'POST',
      path: '/api/v1/admin/wallets/$userId/adjust',
      headers: <String, String>{'idempotency-key': idempotencyKey},
      body: <String, Object?>{
        'mode': mode.apiValue,
        'amountMinor': amountMinor,
        'reason': reason.trim(),
      },
      authRequirement: _AuthRequirement.required,
    );
    return AdjustWalletResult.fromJson(raw);
  }

  // -------------------------------------------------------------------------
  // Analytics, Media & Push Tokens endpoints
  // -------------------------------------------------------------------------

  Future<AnalyticsData> getAnalytics({int? year, int? month}) async {
    final params = <String, String>{
      if (year != null) 'year': year.toString(),
      if (month != null) 'month': month.toString(),
    };
    final raw = await _executeJsonRequest(
      method: 'GET',
      path: '/api/v1/admin/analytics',
      queryParameters: params.isEmpty ? null : params,
      authRequirement: _AuthRequirement.required,
    );
    return AnalyticsData.fromJson(raw);
  }

  Future<UploadedMediaResult> uploadProductImage({
    required List<int> bytes,
    required String filename,
    String mimeType = 'image/jpeg',
  }) async {
    final mediaType = MediaType.parse(mimeType);
    Future<http.Response> sendMultipart(String? accessToken) async {
      final request = http.MultipartRequest(
        'POST',
        serverConfig.apiUri('/api/v1/admin/media/products'),
      );
      request.headers['accept'] = 'application/json';
      if (accessToken != null && accessToken.isNotEmpty) {
        request.headers['authorization'] = 'Bearer $accessToken';
      }
      request.files.add(
        http.MultipartFile.fromBytes(
          'file',
          bytes,
          filename: filename,
          contentType: mediaType,
        ),
      );
      final streamed = await _httpClient.send(request).timeout(_requestTimeout);
      return http.Response.fromStream(streamed);
    }

    final tokens = await getCurrentTokens();
    if (tokens == null || tokens.accessToken.isEmpty) {
      throw const ApiException(
        statusCode: 401,
        code: 'UNAUTHORIZED',
        message: 'Authentication required.',
      );
    }

    var usedAccessToken = tokens.accessToken;
    late http.Response response;
    try {
      response = await sendMultipart(usedAccessToken);
    } on TimeoutException {
      throw const ApiException(
        statusCode: 0,
        code: 'TIMEOUT',
        message: 'Upload request timed out.',
      );
    } catch (err) {
      throw ApiException(
        statusCode: 0,
        code: 'NETWORK_ERROR',
        message: 'Upload failed: $err',
      );
    }

    if (_shouldRefreshOnUnauthorized(response)) {
      final refreshed = await refreshTokensSingleFlight(
        failedAccessToken: usedAccessToken,
      );
      if (refreshed != null && refreshed.accessToken.isNotEmpty) {
        usedAccessToken = refreshed.accessToken;
        try {
          response = await sendMultipart(usedAccessToken);
        } on TimeoutException {
          throw const ApiException(
            statusCode: 0,
            code: 'TIMEOUT',
            message: 'Upload request timed out.',
          );
        } catch (err) {
          throw ApiException(
            statusCode: 0,
            code: 'NETWORK_ERROR',
            message: 'Upload failed: $err',
          );
        }
      }
    }

    final decoded = _decodeResponseOrThrow(response);
    return UploadedMediaResult.fromJson(decoded);
  }

  Future<void> registerPushToken({
    required String token,
    required String platform,
    required String locale,
  }) async {
    await _executeJsonRequest(
      method: 'POST',
      path: '/api/v1/push-tokens',
      body: <String, Object?>{
        'token': token,
        'platform': platform,
        'locale': locale,
      },
      authRequirement: _AuthRequirement.required,
    );
  }

  Future<void> unregisterPushToken({required String token}) async {
    await _executeJsonRequest(
      method: 'DELETE',
      path: '/api/v1/push-tokens',
      body: <String, Object?>{'token': token},
      authRequirement: _AuthRequirement.required,
    );
  }

  // -------------------------------------------------------------------------
  // Core request executor with single-flight 401 refresh + retry
  // -------------------------------------------------------------------------

  Future<Map<String, Object?>> _executeJsonRequest({
    required String method,
    required String path,
    Map<String, String>? queryParameters,
    Map<String, String>? headers,
    Object? body,
    required _AuthRequirement authRequirement,
  }) async {
    String? sentAccessToken;

    if (authRequirement != _AuthRequirement.none) {
      var tokens = await getCurrentTokens();
      if (tokens == null && authRequirement == _AuthRequirement.required) {
        throw const ApiException(
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Authentication required.',
        );
      }
      if (tokens != null && tokens.accessToken.isEmpty) {
        tokens = await refreshTokensSingleFlight();
      }
      if (tokens == null && authRequirement == _AuthRequirement.required) {
        throw const ApiException(
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Authentication required.',
        );
      }
      sentAccessToken = tokens?.accessToken;
    }

    var response = await _sendRaw(
      method: method,
      path: path,
      queryParameters: queryParameters,
      headers: headers,
      body: body,
      accessToken: sentAccessToken,
    );

    if (_shouldRefreshOnUnauthorized(response) &&
        authRequirement != _AuthRequirement.none &&
        sentAccessToken != null &&
        sentAccessToken.isNotEmpty) {
      final refreshed = await refreshTokensSingleFlight(
        failedAccessToken: sentAccessToken,
      );
      if (refreshed != null && refreshed.accessToken.isNotEmpty) {
        response = await _sendRaw(
          method: method,
          path: path,
          queryParameters: queryParameters,
          headers: headers,
          body: body,
          accessToken: refreshed.accessToken,
        );
      }
    }

    return _decodeResponseOrThrow(response);
  }

  bool _shouldRefreshOnUnauthorized(http.Response response) {
    if (response.statusCode != 401) {
      return false;
    }
    final text = response.body.trim();
    if (text.isEmpty) {
      return true;
    }
    try {
      final decoded = asJsonMap(jsonDecode(text));
      final code = asString(asJsonMap(decoded['error'])['code']);
      return code != 'INVALID_CREDENTIALS';
    } on FormatException {
      return true;
    }
  }

  Future<http.Response> _sendRaw({
    required String method,
    required String path,
    Map<String, String>? queryParameters,
    Map<String, String>? headers,
    Object? body,
    String? accessToken,
  }) async {
    final uri = serverConfig.apiUri(path, queryParameters);
    final mergedHeaders = <String, String>{
      'accept': 'application/json',
      if (body != null) 'content-type': 'application/json',
      if (accessToken != null && accessToken.isNotEmpty)
        'authorization': 'Bearer $accessToken',
      ...?headers,
    };

    final encodedBody = body != null ? jsonEncode(body) : null;

    try {
      return await (switch (method) {
        'GET' => _httpClient.get(uri, headers: mergedHeaders),
        'POST' => _httpClient.post(
          uri,
          headers: mergedHeaders,
          body: encodedBody,
        ),
        'PATCH' => _httpClient.patch(
          uri,
          headers: mergedHeaders,
          body: encodedBody,
        ),
        'PUT' => _httpClient.put(
          uri,
          headers: mergedHeaders,
          body: encodedBody,
        ),
        'DELETE' => _httpClient.delete(
          uri,
          headers: mergedHeaders,
          body: encodedBody,
        ),
        _ => throw ArgumentError.value(method, 'method', 'Unsupported HTTP method'),
      }).timeout(_requestTimeout);
    } on TimeoutException {
      throw const ApiException(
        statusCode: 0,
        code: 'TIMEOUT',
        message: 'Request timed out.',
      );
    } on ApiException {
      rethrow;
    } catch (err) {
      throw ApiException(
        statusCode: 0,
        code: 'NETWORK_ERROR',
        message: 'Network request failed: $err',
      );
    }
  }

  Map<String, Object?> _decodeResponseOrThrow(http.Response response) {
    final text = response.body.trim();
    Object? parsed;
    if (text.isNotEmpty) {
      try {
        parsed = jsonDecode(text);
      } on FormatException {
        if (response.statusCode >= 200 && response.statusCode < 300) {
          throw ApiException(
            statusCode: response.statusCode,
            code: 'INVALID_RESPONSE',
            message: 'Server returned invalid JSON.',
          );
        }
        throw ApiException(
          statusCode: response.statusCode,
          code: 'HTTP_${response.statusCode}',
          message: 'HTTP error ${response.statusCode}.',
        );
      }
    }

    final jsonMap = asJsonMap(parsed);
    if (response.statusCode >= 200 && response.statusCode < 300) {
      return jsonMap;
    }

    final errObj = asJsonMap(jsonMap['error']);
    final code = asString(
      errObj['code'],
      'HTTP_${response.statusCode}',
    );
    final message = asString(
      errObj['message'],
      'Request failed with status ${response.statusCode}.',
    );
    final details = errObj['details'] is Map<Object?, Object?>
        ? asJsonMap(errObj['details'])
        : null;
    final requestId = asNullableString(errObj['requestId']);

    throw ApiException(
      statusCode: response.statusCode,
      code: code,
      message: message,
      details: details,
      requestId: requestId,
    );
  }

  Future<void> dispose() async {
    if (_disposed) {
      return;
    }
    _disposed = true;
    await _tokenRefreshedController.close();
    await _sessionExpiredController.close();
    await _tokensClearedController.close();
    if (_ownsHttpClient) {
      _httpClient.close();
    }
  }
}
