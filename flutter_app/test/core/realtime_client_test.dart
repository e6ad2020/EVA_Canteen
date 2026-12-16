import 'package:eva_canteen/core/models/domain_models.dart';
import 'package:eva_canteen/core/network/eva_api_client.dart';
import 'package:eva_canteen/core/network/eva_realtime_client.dart';
import 'package:eva_canteen/core/network/server_config.dart';
import 'package:eva_canteen/core/state/network_providers.dart';
import 'package:eva_canteen/core/storage/token_storage.dart';
import 'package:eva_canteen/features/admin/state/admin_kds_provider.dart';
import 'package:eva_canteen/features/catalog/state/catalog_provider.dart';
import 'package:eva_canteen/features/student/state/student_orders_provider.dart';
import 'package:flutter_test/flutter_test.dart';

import '../helpers/test_app_harness.dart';

void main() {
  group('EvaRealtimeClient /ws/v1 & Provider Deltas', () {
    test(
      'sends first-frame auth, supports in-place re-auth, unauth, and auth.expired refresh',
      () async {
        final backend = MockCanteenBackend();
        final storage = MemoryTokenStorage(
          initialTokens: const AuthTokens(
            accessToken: 'access-student-1',
            refreshToken: 'refresh-student-1',
            expiresIn: 900,
          ),
        );
        final api = EvaApiClient(
          getServerConfig: () => ServerOriginConfig(),
          tokenStorage: storage,
          httpClient: backend.createHttpClient(),
        );
        addTearDown(api.dispose);

        final channel = FakeWebSocketChannel();
        addTearDown(channel.dispose);

        final rt = EvaRealtimeClient(
          apiClient: api,
          getServerConfig: () => ServerOriginConfig(),
          channelFactory: (_) => channel,
        );
        addTearDown(rt.dispose);

        rt.start();
        await Future<void>.delayed(const Duration(milliseconds: 20));

        expect(channel.sentFrames.length, 1);
        expect(channel.sentFrames.first['type'], 'auth');
        expect(channel.sentFrames.first['token'], 'access-student-1');

        // Server signals access token expired on socket -> triggers single-flight
        // refresh and re-authenticates in place without dropping the socket.
        channel.pushServerFrame(<String, Object?>{
          'event': 'auth.expired',
          'v': 1,
          'ts': '2026-12-16T09:00:00.000Z',
          'data': <String, Object?>{},
        });
        await Future<void>.delayed(const Duration(milliseconds: 40));

        final authFrames = channel.sentFrames
            .where((Map<String, Object?> f) => f['type'] == 'auth')
            .toList(growable: false);
        expect(authFrames.length, greaterThanOrEqualTo(2));
        expect(authFrames.last['token'], isNot('access-student-1'));

        // Token wipe triggers unauth frame.
        await api.clearTokens();
        await Future<void>.delayed(const Duration(milliseconds: 20));
        expect(channel.sentFrames.last['type'], 'unauth');
      },
    );

    test(
      'realtime deltas update Catalog, StudentOrders, and AdminKds providers',
      () async {
        final channel = FakeWebSocketChannel();
        addTearDown(channel.dispose);
        final backend = MockCanteenBackend();

        final container = await createTestContainer(
          backend: backend,
          initialTokens: const AuthTokens(
            accessToken: 'access-admin-1',
            refreshToken: 'refresh-admin-1',
            expiresIn: 900,
          ),
        );
        addTearDown(container.dispose);

        await waitForAuthHydration(container);
        await container.read(catalogProvider.notifier).refreshBootstrap(force: true);
        final initialCatalog = container.read(catalogProvider);
        expect(initialCatalog.settings.canteenOpen, isTrue);

        final rt = container.read(realtimeClientProvider);
        container.read(studentOrdersProvider);
        container.read(adminKdsProvider);

        // Seed ord-live-ws on mock backend before pushing M5 kds.order_created delta.
        backend.addOrder(<String, Object?>{
          'id': 'ord-live-ws',
          'orderNumber': '20261216-0099',
          'pickupSequence': 99,
          'businessDate': '2026-12-16',
          'userId': 'user-student',
          'userEmail': 'student@eva.edu',
          'userProfilePic': 'pic2',
          'subtotalMinor': 1500,
          'subtotal': 15.0,
          'discountMinor': 0,
          'discount': 0.0,
          'totalAmountMinor': 1500,
          'totalAmount': 15.0,
          'status': 'pending',
          'paymentMethod': 'cash',
          'createdAt': '2026-12-16T10:00:00.000Z',
          'updatedAt': '2026-12-16T10:00:00.000Z',
          'items': const <Object?>[],
        });

        // Stock delta
        rt.injectTestEvent('product.stock_changed', <String, Object?>{
          'productId': 'prod-burger',
          'quantity': 3,
          'isUnlimited': false,
        });
        // Canteen closed delta
        rt.injectTestEvent('canteen.status_changed', <String, Object?>{
          'canteenOpen': false,
        });
        // KDS incoming order (matches M5 realtime.bridge.ts schema)
        rt.injectTestEvent('kds.order_created', <String, Object?>{
          'orderId': 'ord-live-ws',
          'orderNumber': '20261216-0099',
          'pickupSequence': 99,
          'businessDate': '2026-12-16',
          'userId': 'user-student',
          'status': 'pending',
          'paymentMethod': 'cash',
          'totalAmountMinor': 1500,
          'totalAmount': 15.0,
          'createdAt': '2026-12-16T10:00:00.000Z',
        });

        for (var i = 0; i < 30; i++) {
          final currentKds = container.read(adminKdsProvider);
          if (currentKds.pendingOrders.any((OrderModel o) => o.id == 'ord-live-ws')) {
            break;
          }
          await Future<void>.delayed(const Duration(milliseconds: 10));
        }

        final updatedCatalog = container.read(catalogProvider);
        expect(updatedCatalog.productsById['prod-burger']?.quantity, 3);
        expect(updatedCatalog.settings.canteenOpen, isFalse);

        final kdsState = container.read(adminKdsProvider);
        expect(
          kdsState.pendingOrders.any((OrderModel o) => o.id == 'ord-live-ws'),
          isTrue,
        );
        expect(kdsState.incomingOrderCounter, greaterThanOrEqualTo(1));
      },
    );
  });
}
