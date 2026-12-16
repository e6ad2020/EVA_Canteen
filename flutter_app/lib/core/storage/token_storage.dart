import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

@immutable
class AuthTokens {
  const AuthTokens({
    required this.accessToken,
    required this.refreshToken,
    required this.expiresIn,
  });

  final String accessToken;
  final String refreshToken;
  final int expiresIn;

  factory AuthTokens.fromJson(Map<String, dynamic> json) {
    return AuthTokens(
      accessToken: (json['accessToken'] as String?) ?? '',
      refreshToken: (json['refreshToken'] as String?) ?? '',
      expiresIn: (json['expiresIn'] as num?)?.toInt() ?? 900,
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
    'accessToken': accessToken,
    'refreshToken': refreshToken,
    'expiresIn': expiresIn,
  };

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        other is AuthTokens &&
            accessToken == other.accessToken &&
            refreshToken == other.refreshToken &&
            expiresIn == other.expiresIn;
  }

  @override
  int get hashCode => Object.hash(accessToken, refreshToken, expiresIn);
}

abstract class TokenStorage {
  Future<AuthTokens?> readTokens();
  Future<void> writeTokens(AuthTokens tokens);
  Future<void> clearTokens();
}

class SecureTokenStorage implements TokenStorage {
  SecureTokenStorage({FlutterSecureStorage? storage})
    : _storage = storage ?? const FlutterSecureStorage();

  static const String _kAccessToken = 'eva_access_token_v3';
  static const String _kRefreshToken = 'eva_refresh_token_v3';
  static const String _kExpiresIn = 'eva_access_expires_in_v3';

  final FlutterSecureStorage _storage;

  @override
  Future<AuthTokens?> readTokens() async {
    final access = await _storage.read(key: _kAccessToken);
    final refresh = await _storage.read(key: _kRefreshToken);
    final expiresRaw = await _storage.read(key: _kExpiresIn);

    if (access == null ||
        access.isEmpty ||
        refresh == null ||
        refresh.isEmpty) {
      return null;
    }

    return AuthTokens(
      accessToken: access,
      refreshToken: refresh,
      expiresIn: int.tryParse(expiresRaw ?? '') ?? 900,
    );
  }

  @override
  Future<void> writeTokens(AuthTokens tokens) async {
    await Future.wait(<Future<void>>[
      _storage.write(key: _kAccessToken, value: tokens.accessToken),
      _storage.write(key: _kRefreshToken, value: tokens.refreshToken),
      _storage.write(key: _kExpiresIn, value: tokens.expiresIn.toString()),
    ]);
  }

  @override
  Future<void> clearTokens() async {
    await Future.wait(<Future<void>>[
      _storage.delete(key: _kAccessToken),
      _storage.delete(key: _kRefreshToken),
      _storage.delete(key: _kExpiresIn),
    ]);
  }
}

class MemoryTokenStorage implements TokenStorage {
  MemoryTokenStorage({AuthTokens? initialTokens}) : _tokens = initialTokens;

  AuthTokens? _tokens;

  @override
  Future<AuthTokens?> readTokens() async => _tokens;

  @override
  Future<void> writeTokens(AuthTokens tokens) async {
    _tokens = tokens;
  }

  @override
  Future<void> clearTokens() async {
    _tokens = null;
  }
}
