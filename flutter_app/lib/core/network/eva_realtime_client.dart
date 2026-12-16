import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../models/domain_models.dart';
import '../storage/token_storage.dart';
import 'eva_api_client.dart';
import 'server_config.dart';

enum SocketConnectionPhase { connecting, connected, reconnecting }

class RealtimeEnvelope {
  const RealtimeEnvelope({
    required this.event,
    required this.version,
    required this.ts,
    required this.data,
  });

  factory RealtimeEnvelope.fromJson(Map<String, Object?> json) {
    return RealtimeEnvelope(
      event: asString(json['event']),
      version: asInt(json['v'], 1),
      ts: asString(json['ts']),
      data: asJsonMap(json['data']),
    );
  }

  final String event;
  final int version;
  final String ts;
  final Map<String, Object?> data;
}

typedef WebSocketChannelFactory = WebSocketChannel Function(Uri uri);

class EvaRealtimeClient {
  EvaRealtimeClient({
    required this._apiClient,
    required this._getServerConfig,
    WebSocketChannelFactory? channelFactory,
  }) : _channelFactory = channelFactory ?? WebSocketChannel.connect {
    _tokenRefreshedSub = _apiClient.onTokenRefreshed.listen((
      AuthTokens tokens,
    ) {
      unawaited(authenticate(tokens.accessToken));
    });
    _tokensClearedSub = _apiClient.onTokensCleared.listen((_) {
      unauthenticate();
    });
  }

  final EvaApiClient _apiClient;
  final ServerOriginConfig Function() _getServerConfig;
  final WebSocketChannelFactory _channelFactory;

  final StreamController<SocketConnectionPhase> _phaseController =
      StreamController<SocketConnectionPhase>.broadcast();
  final StreamController<RealtimeEnvelope> _eventsController =
      StreamController<RealtimeEnvelope>.broadcast();
  final StreamController<void> _reconnectedController =
      StreamController<void>.broadcast();

  StreamSubscription<AuthTokens>? _tokenRefreshedSub;
  StreamSubscription<void>? _tokensClearedSub;
  StreamSubscription<Object?>? _channelSub;
  WebSocketChannel? _channel;
  Timer? _reconnectTimer;
  Timer? _pingTimer;

  SocketConnectionPhase _phase = SocketConnectionPhase.connecting;
  int _connectEpoch = 0;
  int _reconnectAttempt = 0;
  bool _hasConnectedOnce = false;
  bool _started = false;
  bool _disposed = false;
  bool _refreshInProgress = false;

  SocketConnectionPhase get phase => _phase;
  Stream<SocketConnectionPhase> get phaseStream => _phaseController.stream;
  Stream<RealtimeEnvelope> get events => _eventsController.stream;
  Stream<void> get reconnectedStream => _reconnectedController.stream;

  void start() {
    if (_disposed || _started) {
      return;
    }
    _started = true;
    unawaited(_connect());
  }

  void reconnectNow() {
    if (_disposed) {
      return;
    }
    _started = true;
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    _reconnectAttempt = 0;
    unawaited(_teardownChannel());
    unawaited(_connect());
  }

  Future<void> authenticate(String accessToken) async {
    if (_disposed || accessToken.trim().isEmpty) {
      return;
    }
    _sendFrame(<String, Object?>{'type': 'auth', 'token': accessToken.trim()});
  }

  void unauthenticate() {
    if (_disposed) {
      return;
    }
    _sendFrame(const <String, Object?>{'type': 'unauth'});
  }

  void sendPing() {
    if (_disposed) {
      return;
    }
    _sendFrame(const <String, Object?>{'type': 'ping'});
  }

  @visibleForTesting
  void injectTestEvent(String event, Map<String, Object?> data) {
    if (_disposed || _eventsController.isClosed) {
      return;
    }
    _eventsController.add(
      RealtimeEnvelope(
        event: event,
        version: 1,
        ts: DateTime.now().toUtc().toIso8601String(),
        data: data,
      ),
    );
  }

  @visibleForTesting
  void setPhaseForTest(SocketConnectionPhase phase) {
    _setPhase(phase);
  }

  Future<void> _connect() async {
    if (_disposed) {
      return;
    }
    final epoch = ++_connectEpoch;
    _setPhase(
      _hasConnectedOnce
          ? SocketConnectionPhase.reconnecting
          : SocketConnectionPhase.connecting,
    );

    final uri = _getServerConfig().wsUri;
    WebSocketChannel channel;
    try {
      channel = _channelFactory(uri);
      await channel.ready;
    } catch (_) {
      if (_disposed || epoch != _connectEpoch) {
        return;
      }
      _scheduleReconnect();
      return;
    }

    if (_disposed || epoch != _connectEpoch) {
      unawaited(channel.sink.close());
      return;
    }

    _channel = channel;
    _reconnectAttempt = 0;
    final wasReconnect = _hasConnectedOnce;
    _hasConnectedOnce = true;
    _setPhase(SocketConnectionPhase.connected);

    _channelSub = channel.stream.listen(
      (Object? rawMessage) {
        _handleIncomingMessage(rawMessage);
      },
      onError: (_) {
        if (_disposed || epoch != _connectEpoch) {
          return;
        }
        _scheduleReconnect();
      },
      onDone: () {
        if (_disposed || epoch != _connectEpoch) {
          return;
        }
        _scheduleReconnect();
      },
      cancelOnError: false,
    );

    _pingTimer?.cancel();
    _pingTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      sendPing();
    });

    final tokens = await _apiClient.getCurrentTokens();
    if (!_disposed &&
        epoch == _connectEpoch &&
        tokens != null &&
        tokens.accessToken.isNotEmpty) {
      await authenticate(tokens.accessToken);
    }

    if (wasReconnect &&
        !_disposed &&
        epoch == _connectEpoch &&
        !_reconnectedController.isClosed) {
      _reconnectedController.add(null);
    }
  }

  void _handleIncomingMessage(Object? rawMessage) {
    if (_disposed || rawMessage == null) {
      return;
    }
    final text = rawMessage is String ? rawMessage : rawMessage.toString();
    Object? decoded;
    try {
      decoded = jsonDecode(text);
    } catch (_) {
      return;
    }

    final map = asJsonMap(decoded);
    if (map.isEmpty) {
      return;
    }

    final envelope = RealtimeEnvelope.fromJson(map);
    if (envelope.event.isEmpty) {
      return;
    }

    if (!_eventsController.isClosed) {
      _eventsController.add(envelope);
    }

    if (envelope.event == 'auth.expired' ||
        (envelope.event == 'auth.error' &&
            asString(envelope.data['code']) == 'TOKEN_EXPIRED')) {
      unawaited(_handleAuthExpiredFrame());
    }
  }

  Future<void> _handleAuthExpiredFrame() async {
    if (_disposed || _refreshInProgress) {
      return;
    }
    _refreshInProgress = true;
    try {
      final refreshed = await _apiClient.refreshTokensSingleFlight();
      if (!_disposed && refreshed != null && refreshed.accessToken.isNotEmpty) {
        await authenticate(refreshed.accessToken);
      }
    } catch (_) {
      // Leave socket on public:catalog room if offline; next reconnect or
      // authenticated REST request will retry single-flight refresh.
    } finally {
      _refreshInProgress = false;
    }
  }

  void _sendFrame(Map<String, Object?> payload) {
    final channel = _channel;
    if (channel == null || _phase != SocketConnectionPhase.connected) {
      return;
    }
    try {
      channel.sink.add(jsonEncode(payload));
    } catch (_) {
      // Socket already closing; onDone/reconnect handles recovery.
    }
  }

  void _scheduleReconnect() {
    if (_disposed) {
      return;
    }
    unawaited(_teardownChannel());
    _setPhase(SocketConnectionPhase.reconnecting);

    if (_reconnectTimer?.isActive ?? false) {
      return;
    }

    const delaysSeconds = <int>[1, 2, 4, 8, 15, 30];
    final index = _reconnectAttempt < delaysSeconds.length
        ? _reconnectAttempt
        : delaysSeconds.length - 1;
    final delay = Duration(seconds: delaysSeconds[index]);
    _reconnectAttempt += 1;

    _reconnectTimer = Timer(delay, () {
      _reconnectTimer = null;
      unawaited(_connect());
    });
  }

  Future<void> _teardownChannel() async {
    _pingTimer?.cancel();
    _pingTimer = null;

    final sub = _channelSub;
    _channelSub = null;
    if (sub != null) {
      await sub.cancel();
    }

    final channel = _channel;
    _channel = null;
    if (channel != null) {
      try {
        await channel.sink.close();
      } catch (_) {
        // Ignore already-closed channel sink errors.
      }
    }
  }

  void _setPhase(SocketConnectionPhase next) {
    if (_phase == next || _disposed) {
      return;
    }
    _phase = next;
    if (!_phaseController.isClosed) {
      _phaseController.add(next);
    }
  }

  Future<void> dispose() async {
    if (_disposed) {
      return;
    }
    _disposed = true;
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    _pingTimer?.cancel();
    _pingTimer = null;

    await _tokenRefreshedSub?.cancel();
    await _tokensClearedSub?.cancel();
    await _channelSub?.cancel();
    _channelSub = null;
    await _teardownChannel();

    await _phaseController.close();
    await _eventsController.close();
    await _reconnectedController.close();
  }
}
