import '../localization/eva_i18n.dart';

class ApiException implements Exception {
  const ApiException({
    required this.statusCode,
    required this.code,
    required this.message,
    this.details,
    this.requestId,
  });

  final int statusCode;
  final String code;
  final String message;
  final Map<String, dynamic>? details;
  final String? requestId;

  bool get isAuthFailure => statusCode == 401;

  bool get isRateLimited => code == 'RATE_LIMITED' || statusCode == 429;

  @override
  String toString() =>
      'ApiException($statusCode, $code, $message${requestId != null ? ', req=$requestId' : ''})';
}

String localizeApiError(Object error, EvaTranslator i18n) {
  if (error is! ApiException) {
    return i18n.t('err_unexpected');
  }
  final codeKey = switch (error.code) {
    'INVALID_CREDENTIALS' => 'err_invalid_credentials',
    'EMAIL_ALREADY_EXISTS' => 'err_email_exists',
    'ACCOUNT_DISABLED' => 'err_account_disabled',
    'TOKEN_EXPIRED' || 'UNAUTHORIZED' || 'INVALID_TOKEN' => 'err_session_expired',
    'REFRESH_TOKEN_REUSED' || 'INVALID_REFRESH_TOKEN' => 'err_session_expired',
    'WALLET_AUTH_REQUIRED' => 'sign_in_to_checkout',
    'INSUFFICIENT_BALANCE' => 'err_insufficient_balance',
    'INSUFFICIENT_STOCK' => 'err_insufficient_stock',
    'PRODUCT_UNAVAILABLE' => 'err_product_unavailable',
    'CANTEEN_CLOSED' => 'canteen_closed_browse_banner',
    'PAYMENT_METHOD_DISABLED' => 'err_payment_disabled',
    'INVALID_ORDER_TRANSITION' => 'err_invalid_transition',
    'CANNOT_CANCEL_PREPARING_ORDER' => 'err_cannot_cancel_preparing',
    'CATEGORY_NOT_EMPTY' => 'err_category_not_empty',
    'IDEMPOTENCY_KEY_CONFLICT' => 'err_idempotency_conflict',
    'IDEMPOTENCY_IN_PROGRESS' => 'err_idempotency_in_progress',
    'RATE_LIMITED' => 'err_rate_limited',
    'VALIDATION_ERROR' => 'err_validation',
    'FORBIDDEN' => 'err_forbidden',
    'NETWORK_ERROR' => 'err_network',
    'TIMEOUT' => 'err_timeout',
    _ => '',
  };

  if (codeKey.isNotEmpty) {
    return i18n.t(codeKey);
  }
  return error.message.trim().isNotEmpty
      ? error.message
      : i18n.t('err_unexpected');
}
