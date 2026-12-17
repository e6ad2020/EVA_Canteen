import 'package:flutter/foundation.dart';

class ServerOriginConfig {
  ServerOriginConfig({this.customHttpOrigin});

  static const String defaultOrigin =
      'https://eva-canteen-backend.onrender.com';

  String? customHttpOrigin;

  @visibleForTesting
  static bool isStaticFrontendHost(String host) {
    final normalized = host.toLowerCase();
    return normalized.endsWith('github.io') ||
        normalized.endsWith('pages.dev') ||
        normalized.endsWith('workers.dev') ||
        normalized.endsWith('netlify.app') ||
        normalized.endsWith('vercel.app');
  }

  @visibleForTesting
  static String resolveOriginForWebBase(Uri base) {
    if (base.scheme == 'http' || base.scheme == 'https') {
      if (!isStaticFrontendHost(base.host)) {
        return '${base.scheme}://${base.authority}';
      }
    }
    return defaultOrigin;
  }

  String get httpBaseUrl {
    final override = customHttpOrigin?.trim();
    if (override != null && override.isNotEmpty) {
      return override.endsWith('/')
          ? override.substring(0, override.length - 1)
          : override;
    }
    if (kIsWeb) {
      return resolveOriginForWebBase(Uri.base);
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
