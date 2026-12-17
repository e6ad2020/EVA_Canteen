import 'package:eva_canteen/core/network/server_config.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('ServerOriginConfig', () {
    test('recognizes static frontend hosting domains including workers.dev', () {
      expect(
        ServerOriginConfig.isStaticFrontendHost(
          'eva-canteen.eyad-dodo123456789.workers.dev',
        ),
        isTrue,
      );
      expect(
        ServerOriginConfig.isStaticFrontendHost('EVA-CANTEEN.WORKERS.DEV'),
        isTrue,
      );
      expect(
        ServerOriginConfig.isStaticFrontendHost('eva-canteen.pages.dev'),
        isTrue,
      );
      expect(
        ServerOriginConfig.isStaticFrontendHost('e6ad2020.github.io'),
        isTrue,
      );
      expect(
        ServerOriginConfig.isStaticFrontendHost('canteen.netlify.app'),
        isTrue,
      );
      expect(
        ServerOriginConfig.isStaticFrontendHost('canteen.vercel.app'),
        isTrue,
      );
      expect(
        ServerOriginConfig.isStaticFrontendHost(
          'eva-canteen-backend.onrender.com',
        ),
        isFalse,
      );
      expect(ServerOriginConfig.isStaticFrontendHost('localhost'), isFalse);
    });

    test('falls back to defaultOrigin for static web origins like workers.dev', () {
      expect(
        ServerOriginConfig.resolveOriginForWebBase(
          Uri.parse('https://eva-canteen.eyad-dodo123456789.workers.dev/menu'),
        ),
        ServerOriginConfig.defaultOrigin,
      );
      expect(
        ServerOriginConfig.resolveOriginForWebBase(
          Uri.parse('https://eva-canteen-backend.onrender.com/menu'),
        ),
        'https://eva-canteen-backend.onrender.com',
      );
      expect(
        ServerOriginConfig.resolveOriginForWebBase(
          Uri.parse('file:///index.html'),
        ),
        ServerOriginConfig.defaultOrigin,
      );
    });

    test('honors customHttpOrigin override, strips trailing slash, and derives wsUri', () {
      final httpsConfig = ServerOriginConfig(
        customHttpOrigin: 'https://api.example.com/',
      );
      expect(httpsConfig.httpBaseUrl, 'https://api.example.com');
      expect(
        httpsConfig.wsUri.toString(),
        'wss://api.example.com/ws/v1',
      );

      final httpConfig = ServerOriginConfig(
        customHttpOrigin: 'http://localhost:3000/',
      );
      expect(httpConfig.httpBaseUrl, 'http://localhost:3000');
      expect(httpConfig.wsUri.toString(), 'ws://localhost:3000/ws/v1');
    });
  });
}
