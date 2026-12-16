import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;

import '../network/eva_api_client.dart';
import '../network/eva_realtime_client.dart';
import '../network/server_config.dart';
import '../storage/token_storage.dart';
import 'app_preferences_provider.dart';

final tokenStorageProvider = Provider<TokenStorage>(
  (Ref ref) => SecureTokenStorage(),
);

final httpClientProvider = Provider<http.Client>((Ref ref) {
  final client = http.Client();
  ref.onDispose(client.close);
  return client;
});

final realtimeAutoStartProvider = Provider<bool>((Ref ref) => true);

final serverConfigProvider = Provider<ServerOriginConfig>((Ref ref) {
  final customOrigin = ref.watch(
    appPreferencesProvider.select((AppPreferencesState s) => s.customServerOrigin),
  );
  return ServerOriginConfig(customHttpOrigin: customOrigin);
});

final apiClientProvider = Provider<EvaApiClient>((Ref ref) {
  final client = EvaApiClient(
    getServerConfig: () => ref.read(serverConfigProvider),
    tokenStorage: ref.watch(tokenStorageProvider),
    httpClient: ref.watch(httpClientProvider),
  );
  ref.onDispose(() {
    unawaited(client.dispose());
  });
  return client;
});

final realtimeClientProvider = Provider<EvaRealtimeClient>((Ref ref) {
  final client = EvaRealtimeClient(
    apiClient: ref.watch(apiClientProvider),
    getServerConfig: () => ref.read(serverConfigProvider),
  );
  if (ref.watch(realtimeAutoStartProvider)) {
    client.start();
  }
  ref.onDispose(() {
    unawaited(client.dispose());
  });
  return client;
});

class ConnectionPhaseNotifier extends Notifier<SocketConnectionPhase> {
  StreamSubscription<SocketConnectionPhase>? _sub;

  @override
  SocketConnectionPhase build() {
    final realtime = ref.watch(realtimeClientProvider);
    unawaited(_sub?.cancel());
    _sub = realtime.phaseStream.listen((SocketConnectionPhase next) {
      state = next;
    });
    ref.onDispose(() {
      unawaited(_sub?.cancel());
      _sub = null;
    });
    return realtime.phase;
  }
}

final connectionPhaseProvider =
    NotifierProvider<ConnectionPhaseNotifier, SocketConnectionPhase>(
      ConnectionPhaseNotifier.new,
    );
