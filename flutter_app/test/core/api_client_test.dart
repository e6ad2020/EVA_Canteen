import 'package:eva_canteen/core/localization/eva_i18n.dart';
import 'package:eva_canteen/core/models/domain_models.dart';
import 'package:eva_canteen/core/network/api_error.dart';
import 'package:eva_canteen/core/network/eva_api_client.dart';
import 'package:eva_canteen/core/network/server_config.dart';
import 'package:eva_canteen/core/storage/token_storage.dart';
import 'package:flutter_test/flutter_test.dart';

import '../helpers/test_app_harness.dart';

void main() {
  group('EvaApiClient REST & Refresh Rotation', () {
    test(
      'single-flight refresh lock shares 1 /auth/refresh across 3 concurrent 401s',
      () async {
        final backend = MockCanteenBackend();
        backend.expireAccessTokenOnce('access-student-1');
        final storage = MemoryTokenStorage(
          initialTokens: const AuthTokens(
            accessToken: 'access-student-1',
            refreshToken: 'refresh-student-1',
            expiresIn: 900,
          ),
        );
        final client = EvaApiClient(
          getServerConfig: () => ServerOriginConfig(),
          tokenStorage: storage,
          httpClient: backend.createHttpClient(),
        );
        addTearDown(client.dispose);

        final refreshedEvents = <AuthTokens>[];
        final sub = client.onTokenRefreshed.listen(refreshedEvents.add);
        addTearDown(sub.cancel);

        final results = await Future.wait<Object>(<Future<Object>>[
          client.getMe(),
          client.getMyWallet(),
          client.getMyOrders(),
        ]);

        expect((results[0] as UserProfile).email, 'student@eva.edu');
        expect((results[1] as WalletBalance).balanceMinor, 20000);
        expect((results[2] as PaginatedList<OrderModel>).data.length, 2);

        final refreshCalls = backend.requests
            .where(
              (RecordedHttpRequest r) =>
                  r.method == 'POST' && r.uri.path == '/api/v1/auth/refresh',
            )
            .toList(growable: false);
        expect(refreshCalls.length, 1);

        final saved = await storage.readTokens();
        expect(saved, isNotNull);
        expect(saved!.accessToken, isNot('access-student-1'));
        expect(saved.refreshToken, isNot('refresh-student-1'));
        expect(refreshedEvents.length, 1);
      },
    );

    test('401 INVALID_CREDENTIALS on login skips refresh retry', () async {
      final backend = MockCanteenBackend();
      final storage = MemoryTokenStorage(
        initialTokens: const AuthTokens(
          accessToken: 'access-student-1',
          refreshToken: 'refresh-student-1',
          expiresIn: 900,
        ),
      );
      final client = EvaApiClient(
        getServerConfig: () => ServerOriginConfig(),
        tokenStorage: storage,
        httpClient: backend.createHttpClient(),
      );
      addTearDown(client.dispose);

      await expectLater(
        () => client.login(email: 'student@eva.edu', password: 'wrong-password'),
        throwsA(
          isA<ApiException>().having(
            (ApiException e) => e.code,
            'code',
            'INVALID_CREDENTIALS',
          ),
        ),
      );

      final refreshCalls = backend.requests.where(
        (RecordedHttpRequest r) => r.uri.path == '/api/v1/auth/refresh',
      );
      expect(refreshCalls, isEmpty);
    });

    test('getBootstrap sends If-None-Match and honors 304 Not Modified', () async {
      final backend = MockCanteenBackend();
      final client = EvaApiClient(
        getServerConfig: () => ServerOriginConfig(),
        tokenStorage: MemoryTokenStorage(),
        httpClient: backend.createHttpClient(),
      );
      addTearDown(client.dispose);

      final first = await client.getBootstrap();
      expect(first.notModified, isFalse);
      expect(first.etag, backend.currentEtag);
      expect(first.data?.products.length, 4);

      final second = await client.getBootstrap(ifNoneMatch: first.etag);
      expect(second.notModified, isTrue);
      expect(second.data, isNull);
      expect(
        backend.requests.last.headers['if-none-match'],
        backend.currentEtag,
      );
    });

    test(
      'createOrder and adjustWallet attach Idempotency-Key headers and cache replay',
      () async {
        final backend = MockCanteenBackend();
        final storage = MemoryTokenStorage(
          initialTokens: const AuthTokens(
            accessToken: 'access-admin-1',
            refreshToken: 'refresh-admin-1',
            expiresIn: 900,
          ),
        );
        final client = EvaApiClient(
          getServerConfig: () => ServerOriginConfig(),
          tokenStorage: storage,
          httpClient: backend.createHttpClient(),
        );
        addTearDown(client.dispose);

        final firstOrder = await client.createOrder(
          items: const <OrderLineInput>[
            OrderLineInput(productId: 'prod-burger', quantity: 1),
          ],
          paymentMethod: PaymentMethod.cash,
          idempotencyKey: 'idem-order-123',
        );
        final replayedOrder = await client.createOrder(
          items: const <OrderLineInput>[
            OrderLineInput(productId: 'prod-burger', quantity: 1),
          ],
          paymentMethod: PaymentMethod.cash,
          idempotencyKey: 'idem-order-123',
        );
        expect(replayedOrder.order.id, firstOrder.order.id);
        expect(
          backend.requests
              .where((RecordedHttpRequest r) => r.uri.path == '/api/v1/orders')
              .first
              .headers['idempotency-key'],
          'idem-order-123',
        );

        final adj = await client.adjustWallet(
          userId: 'user-student',
          mode: WalletAdjustMode.credit,
          amountMinor: 5000,
          reason: 'Bonus',
          idempotencyKey: 'idem-wallet-456',
        );
        expect(adj.user.balanceMinor, 25000);
        expect(
          backend.requests.last.headers['idempotency-key'],
          'idem-wallet-456',
        );
      },
    );

    test('localizeApiError maps error codes to EN and AR messages', () {
      const en = EvaTranslator(
        langCode: 'en',
        cmsTranslations: <String, Map<String, String>>{},
      );
      const ar = EvaTranslator(
        langCode: 'ar',
        cmsTranslations: <String, Map<String, String>>{},
      );

      const insufficient = ApiException(
        statusCode: 409,
        code: 'INSUFFICIENT_BALANCE',
        message: 'raw',
      );
      expect(
        localizeApiError(insufficient, en),
        en.t('err_insufficient_balance'),
      );
      expect(
        localizeApiError(insufficient, ar),
        ar.t('err_insufficient_balance'),
      );

      const unknown = FormatException('unexpected');
      expect(localizeApiError(unknown, en), en.t('err_unexpected'));
    });
  });
}
