import 'dart:io';

import 'package:eva_canteen/core/models/domain_models.dart';
import 'package:eva_canteen/core/network/eva_api_client.dart';
import 'package:eva_canteen/core/network/eva_realtime_client.dart';
import 'package:eva_canteen/core/network/server_config.dart';
import 'package:eva_canteen/core/storage/token_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:uuid/uuid.dart';

String _resolveLiveBaseUrl() {
  const fromDefine = String.fromEnvironment('LIVE_E2E_BASE_URL');
  if (fromDefine.trim().isNotEmpty) {
    return fromDefine.trim();
  }
  final fromEnv = Platform.environment['LIVE_E2E_BASE_URL'] ?? '';
  if (fromEnv.trim().isNotEmpty) {
    return fromEnv.trim();
  }
  throw StateError(
    'LIVE_E2E_BASE_URL must be set to run live_e2e_test.dart.',
  );
}

void main() {
  setUpAll(() {
    HttpOverrides.global = null;
  });

  test('Live Fastify + Postgres 16 full Flutter client contract E2E', () async {
    final baseUrl = _resolveLiveBaseUrl();
    final serverConfig = ServerOriginConfig(customHttpOrigin: baseUrl);

    final studentStorage = MemoryTokenStorage();
    final studentApi = EvaApiClient(
      getServerConfig: () => serverConfig,
      tokenStorage: studentStorage,
    );
    addTearDown(studentApi.dispose);

    final adminStorage = MemoryTokenStorage();
    final adminApi = EvaApiClient(
      getServerConfig: () => serverConfig,
      tokenStorage: adminStorage,
    );
    addTearDown(adminApi.dispose);

    // 1. Bootstrap 200 + ETag -> 304
    final bootstrap1 = await studentApi.getBootstrap();
    expect(bootstrap1.notModified, isFalse);
    expect(bootstrap1.etag, isNotNull);
    final data = bootstrap1.data!;
    expect(data.categories, isNotEmpty);
    expect(data.products, isNotEmpty);

    final bootstrap2 = await studentApi.getBootstrap(
      ifNoneMatch: bootstrap1.etag,
    );
    expect(bootstrap2.notModified, isTrue);

    // Pick a finite-stock active product from the seeded catalog.
    final targetProduct = data.products.firstWhere(
      (ProductItem p) => !p.isArchived && !p.isUnlimited && p.quantity >= 3,
    );
    final initialQty = targetProduct.quantity;

    // 2. Student login + refresh rotation
    final studentSession = await studentApi.login(
      email: 'student@eva.edu',
      password: 'student123456',
    );
    expect(studentSession.user.role, UserRole.student);
    final initialWallet = await studentApi.getMyWallet();
    final startingBalanceMinor = initialWallet.balanceMinor;

    final rotatedTokens = await studentApi.refreshTokensSingleFlight();
    expect(rotatedTokens, isNotNull);
    expect(
      rotatedTokens!.accessToken,
      isNot(studentSession.tokens.accessToken),
    );
    final meAfterRefresh = await studentApi.getMe();
    expect(meAfterRefresh.email, 'student@eva.edu');

    // 3. Connect Admin /ws/v1 socket and verify auth.ok
    await adminApi.login(
      email: 'admin@canteen.app',
      password: 'admin123456',
    );
    final adminRt = EvaRealtimeClient(
      apiClient: adminApi,
      getServerConfig: () => serverConfig,
    );
    addTearDown(adminRt.dispose);

    final receivedEvents = <RealtimeEnvelope>[];
    final eventSub = adminRt.events.listen(receivedEvents.add);
    addTearDown(eventSub.cancel);

    adminRt.start();
    final authOkFuture = adminRt.events
        .firstWhere((RealtimeEnvelope e) => e.event == 'auth.ok')
        .timeout(const Duration(seconds: 5));
    await authOkFuture;

    // 4. Student quotes & places an idempotent wallet order + replays Idempotency-Key
    final lineInputs = <OrderLineInput>[
      OrderLineInput(productId: targetProduct.id, quantity: 1),
    ];
    final quote = await studentApi.quoteOrder(lineInputs);
    expect(quote.totalAmountMinor, greaterThan(0));

    final idemKey = const Uuid().v4();
    final created = await studentApi.createOrder(
      items: lineInputs,
      paymentMethod: PaymentMethod.wallet,
      idempotencyKey: idemKey,
    );
    final replayed = await studentApi.createOrder(
      items: lineInputs,
      paymentMethod: PaymentMethod.wallet,
      idempotencyKey: idemKey,
    );
    expect(replayed.order.id, created.order.id);
    expect(created.order.status, OrderStatus.pending);

    // Wait briefly for /ws/v1 push deltas to reach admin KDS socket.
    final deadline = DateTime.now().add(const Duration(seconds: 5));
    while (DateTime.now().isBefore(deadline)) {
      final hasKdsCreate = receivedEvents.any(
        (RealtimeEnvelope e) =>
            e.event == 'kds.order_created' &&
            asJsonMap(e.data['order'])['id'] == created.order.id,
      );
      final hasStockDelta = receivedEvents.any(
        (RealtimeEnvelope e) =>
            e.event == 'product.stock_changed' &&
            asString(e.data['productId']) == targetProduct.id,
      );
      if (hasKdsCreate && hasStockDelta) {
        break;
      }
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }
    expect(
      receivedEvents.any((RealtimeEnvelope e) => e.event == 'kds.order_created'),
      isTrue,
    );
    expect(
      receivedEvents.any(
        (RealtimeEnvelope e) => e.event == 'product.stock_changed',
      ),
      isTrue,
    );

    // 5. Student order history & wallet transactions reflect the debit.
    final myOrders = await studentApi.getMyOrders(limit: 10);
    expect(
      myOrders.data.any((OrderModel o) => o.id == created.order.id),
      isTrue,
    );
    final myTx = await studentApi.getMyWalletTransactions(limit: 10);
    expect(
      myTx.data.any((WalletTransactionItem t) => t.orderId == created.order.id),
      isTrue,
    );

    // 6. Cancel pending order -> verify stock and wallet balance restore.
    final cancelled = await studentApi.cancelOrder(
      created.order.id,
      reason: 'E2E automated cancel verification',
    );
    expect(cancelled.status, OrderStatus.cancelled);

    final walletAfterCancel = await studentApi.getMyWallet();
    expect(walletAfterCancel.balanceMinor, startingBalanceMinor);

    final bootstrapAfterCancel = await studentApi.getBootstrap();
    final restoredProduct = bootstrapAfterCancel.data!.products.firstWhere(
      (ProductItem p) => p.id == targetProduct.id,
    );
    expect(restoredProduct.quantity, initialQty);

    // 7. Admin KDS, Wallets, and Analytics endpoints respond cleanly.
    final adminOrders = await adminApi.getAdminOrders(limit: 10);
    expect(
      adminOrders.data.any((OrderModel o) => o.id == created.order.id),
      isTrue,
    );
    final adminWallets = await adminApi.getAdminWallets(limit: 10);
    expect(adminWallets.users, isNotEmpty);
    final analytics = await adminApi.getAnalytics();
    expect(analytics.selectedYear, greaterThanOrEqualTo(2026));
  });
}
