import 'package:flutter/foundation.dart';

class ServerOriginConfig {
  ServerOriginConfig({this.customHttpOrigin});

  static const String defaultOrigin =
      'https://eva-canteen-backend.onrender.com';

  String? customHttpOrigin;

  String get httpBaseUrl {
    final override = customHttpOrigin?.trim();
    if (override != null && override.isNotEmpty) {
      return override.endsWith('/')
          ? override.substring(0, override.length - 1)
          : override;
    }
    if (kIsWeb) {
      final base = Uri.base;
      if (base.scheme == 'http' || base.scheme == 'https') {
        final host = base.host.toLowerCase();
        final isStaticHost =
            host.endsWith('github.io') ||
            host.endsWith('pages.dev') ||
            host.endsWith('netlify.app') ||
            host.endsWith('vercel.app');
        if (!isStaticHost) {
          return '${base.scheme}://${base.authority}';
        }
      }
    }
    return defaultOrigin;
  }

  Uri apiUri(String path, [Map<String, String>? queryParameters]) {
    final normalizedPath = path.startsWith('/') ? path : '/$path';
    final parsed = Uri.parse('$httpBaseUrl$normalizedPath');
    if (queryParameters == null || queryParameters.isEmpty) {
      return parsed;
    }
    return parsed.replace(queryParameters: queryParameters);
  }

  Uri get wsUri {
    final httpUri = Uri.parse(httpBaseUrl);
    final scheme = httpUri.scheme == 'https' ? 'wss' : 'ws';
    final basePath = httpUri.path.endsWith('/')
        ? httpUri.path.substring(0, httpUri.path.length - 1)
        : httpUri.path;
    return httpUri.replace(scheme: scheme, path: '$basePath/ws/v1');
  }

  String resolveMediaUrl(String rawUrl) {
    final trimmed = rawUrl.trim();
    if (trimmed.isEmpty) return '';
    if (trimmed.startsWith('http://') ||
        trimmed.startsWith('https://') ||
        trimmed.startsWith('data:')) {
      return trimmed;
    }
    final slashPrefixed = trimmed.startsWith('/') ? trimmed : '/$trimmed';
    return '$httpBaseUrl$slashPrefixed';
  }
}
