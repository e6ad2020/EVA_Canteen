import 'package:equatable/equatable.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

class UiNotice extends Equatable {
  const UiNotice({
    required this.id,
    required this.message,
    this.isError = false,
    this.isCelebration = false,
    this.orderId,
  });

  final int id;
  final String message;
  final bool isError;
  final bool isCelebration;
  final String? orderId;

  @override
  List<Object?> get props => <Object?>[
    id,
    message,
    isError,
    isCelebration,
    orderId,
  ];
}

class UiNoticeNotifier extends Notifier<UiNotice?> {
  int _nextId = 1;

  @override
  UiNotice? build() => null;

  void show(
    String message, {
    bool isError = false,
    bool isCelebration = false,
    String? orderId,
  }) {
    final trimmed = message.trim();
    if (trimmed.isEmpty) {
      return;
    }
    state = UiNotice(
      id: _nextId++,
      message: trimmed,
      isError: isError,
      isCelebration: isCelebration,
      orderId: orderId,
    );
  }

  void clear() {
    state = null;
  }
}

final uiNoticeProvider = NotifierProvider<UiNoticeNotifier, UiNotice?>(
  UiNoticeNotifier.new,
);
