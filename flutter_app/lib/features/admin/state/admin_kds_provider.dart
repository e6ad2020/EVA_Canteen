import 'dart:async';

import 'package:equatable/equatable.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/localization/eva_i18n.dart';
import '../../../core/models/domain_models.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/eva_realtime_client.dart';
import '../../../core/state/app_preferences_provider.dart';
import '../../../core/state/network_providers.dart';
import '../../../core/state/ui_notice_provider.dart';
import '../../auth/state/auth_provider.dart';
import '../../catalog/state/catalog_provider.dart';

class AdminKdsState extends Equatable {
  const AdminKdsState({
    this.orders = const <OrderModel>[],
    this.pendingOrders = const <OrderModel>[],
    this.preparingOrders = const <OrderModel>[],
    this.readyOrders = const <OrderModel>[],
    this.deliveredOrders = const <OrderModel>[],
    this.cancelledOrders = const <OrderModel>[],
    this.archiveOrders = const <OrderModel>[],
    this.showArchive = false,
    this.statusFilter,
    this.dateFilter,
    this.searchQuery = '',
    this.nextCursor,
    this.hasMore = false,
    this.isLoading = false,
    this.isLoadingMore = false,
    this.isMutating = false,
    this.mutatingOrderId,
    this.incomingOrderCounter = 0,
    this.error,
  });

  final List<OrderModel> orders;
  final List<OrderModel> pendingOrders;
  final List<OrderModel> preparingOrders;
  final List<OrderModel> readyOrders;
  final List<OrderModel> deliveredOrders;
  final List<OrderModel> cancelledOrders;
  final List<OrderModel> archiveOrders;
  final bool showArchive;
  final OrderStatus? statusFilter;
  final String? dateFilter;
  final String searchQuery;
  final String? nextCursor;
  final bool hasMore;
  final bool isLoading;
  final bool isLoadingMore;
  final bool isMutating;
  final String? mutatingOrderId;
  final int incomingOrderCounter;
  final String? error;

  int get activeKdsCount =>
      pendingOrders.length + preparingOrders.length + readyOrders.length;

  AdminKdsState copyWith({
    List<OrderModel>? orders,
    List<OrderModel>? pendingOrders,
    List<OrderModel>? preparingOrders,
    List<OrderModel>? readyOrders,
    List<OrderModel>? deliveredOrders,
    List<OrderModel>? cancelledOrders,
    List<OrderModel>? archiveOrders,
    bool? showArchive,
    Object? statusFilter = _sentinel,
    Object? dateFilter = _sentinel,
    String? searchQuery,
    Object? nextCursor = _sentinel,
    bool? hasMore,
    bool? isLoading,
    bool? isLoadingMore,
    bool? isMutating,
    Object? mutatingOrderId = _sentinel,
    int? incomingOrderCounter,
    Object? error = _sentinel,
  }) {
    return AdminKdsState(
      orders: orders ?? this.orders,
      pendingOrders: pendingOrders ?? this.pendingOrders,
      preparingOrders: preparingOrders ?? this.preparingOrders,
      readyOrders: readyOrders ?? this.readyOrders,
      deliveredOrders: deliveredOrders ?? this.deliveredOrders,
      cancelledOrders: cancelledOrders ?? this.cancelledOrders,
      archiveOrders: archiveOrders ?? this.archiveOrders,
      showArchive: showArchive ?? this.showArchive,
      statusFilter: statusFilter == _sentinel
          ? this.statusFilter
          : statusFilter as OrderStatus?,
      dateFilter: dateFilter == _sentinel
          ? this.dateFilter
          : dateFilter as String?,
      searchQuery: searchQuery ?? this.searchQuery,
      nextCursor: nextCursor == _sentinel
          ? this.nextCursor
          : nextCursor as String?,
      hasMore: hasMore ?? this.hasMore,
      isLoading: isLoading ?? this.isLoading,
      isLoadingMore: isLoadingMore ?? this.isLoadingMore,
      isMutating: isMutating ?? this.isMutating,
      mutatingOrderId: mutatingOrderId == _sentinel
          ? this.mutatingOrderId
          : mutatingOrderId as String?,
      incomingOrderCounter: incomingOrderCounter ?? this.incomingOrderCounter,
      error: error == _sentinel ? this.error : error as String?,
    );
  }

  @override
  List<Object?> get props => <Object?>[
    orders,
    pendingOrders,
    preparingOrders,
    readyOrders,
    deliveredOrders,
    cancelledOrders,
    archiveOrders,
    showArchive,
    statusFilter,
    dateFilter,
    searchQuery,
    nextCursor,
    hasMore,
    isLoading,
    isLoadingMore,
    isMutating,
    mutatingOrderId,
    incomingOrderCounter,
    error,
  ];
}

class AdminKdsNotifier extends Notifier<AdminKdsState> {
  StreamSubscription<RealtimeEnvelope>? _wsSub;
  StreamSubscription<void>? _reconnectSub;
  int _fetchEpoch = 0;
  bool _initialRefreshHandled = false;
  String? _pendingCursor;
  String? _preparingCursor;
  String? _readyCursor;
  String? _deliveredCursor;
  String? _cancelledCursor;

  @override
  AdminKdsState build() {
    _initialRefreshHandled = false;
    final isOperator = ref.watch(
      authProvider.select((AuthState s) => s.isOperator),
    );
    final realtime = ref.watch(realtimeClientProvider);

    unawaited(_wsSub?.cancel());
    _wsSub = realtime.events.listen((RealtimeEnvelope envelope) {
      if (!ref.mounted) {
        return;
      }
      _handleRealtimeEvent(envelope);
    });

    unawaited(_reconnectSub?.cancel());
    _reconnectSub = realtime.reconnectedStream.listen((_) {
      if (!ref.mounted) {
        return;
      }
      if (ref.read(authProvider).isOperator) {
        unawaited(refresh(silent: true));
      }
    });

    ref.onDispose(() {
      unawaited(_wsSub?.cancel());
      _wsSub = null;
      unawaited(_reconnectSub?.cancel());
      _reconnectSub = null;
    });

    if (!isOperator) {
      return const AdminKdsState();
    }

    unawaited(
      Future<void>.microtask(() async {
        if (!ref.mounted || _initialRefreshHandled) {
          return;
        }
        await refresh();
      }),
    );
    return const AdminKdsState(isLoading: true);
  }

  void _handleRealtimeEvent(RealtimeEnvelope envelope) {
    if (!ref.mounted || !ref.read(authProvider).isOperator) {
      return;
    }

    switch (envelope.event) {
      case 'kds.order_created':
        state = state.copyWith(
          incomingOrderCounter: state.incomingOrderCounter + 1,
        );
        unawaited(refresh(silent: true));
      case 'kds.order_updated':
        final orderId = asString(envelope.data['orderId']);
        if (orderId.isEmpty) {
          return;
        }
        final nextStatus = OrderStatus.fromJson(envelope.data['status']);
        final updatedAt = asString(
          envelope.data['updatedAt'],
          DateTime.now().toUtc().toIso8601String(),
        );
        var found = false;
        final updatedList = state.orders
            .map((OrderModel existing) {
              if (existing.id != orderId) {
                return existing;
              }
              found = true;
              return existing.copyWith(
                status: nextStatus,
                updatedAt: updatedAt,
              );
            })
            .toList(growable: false);

        if (found) {
          state = _withSortedBuckets(state.copyWith(orders: updatedList));
        } else {
          unawaited(refresh(silent: true));
        }
      default:
        break;
    }
  }

  Future<void> setShowArchive(bool showArchive) async {
    if (state.showArchive == showArchive) {
      return;
    }
    state = state.copyWith(
      showArchive: showArchive,
      statusFilter: null,
      nextCursor: null,
      hasMore: false,
    );
    await refresh();
  }

  Future<void> setFilters({
    Object? statusFilter = _sentinel,
    Object? dateFilter = _sentinel,
    String? searchQuery,
  }) async {
    state = state.copyWith(
      statusFilter: statusFilter,
      dateFilter: dateFilter,
      searchQuery: searchQuery ?? state.searchQuery,
      nextCursor: null,
      hasMore: false,
    );
    await refresh();
  }

  Future<void> refresh({bool silent = false}) async {
    if (!ref.mounted) {
      return;
    }
    _initialRefreshHandled = true;
    if (!ref.read(authProvider).isOperator) {
      state = const AdminKdsState();
      return;
    }

    final epoch = ++_fetchEpoch;
    _pendingCursor = null;
    _preparingCursor = null;
    _readyCursor = null;
    _deliveredCursor = null;
    _cancelledCursor = null;

    if (!silent) {
      state = state.copyWith(isLoading: true, error: null);
    }

    final api = ref.read(apiClientProvider);
    final query = state.searchQuery.trim().isEmpty
        ? null
        : state.searchQuery.trim();
    final date = (state.dateFilter?.trim().isEmpty ?? true)
        ? null
        : state.dateFilter!.trim();

    try {
      if (state.statusFilter != null) {
        final page = await api.getAdminOrders(
          limit: 30,
          status: state.statusFilter,
          date: date,
          query: query,
        );
        if (!ref.mounted || epoch != _fetchEpoch) {
          return;
        }
        state = _withSortedBuckets(
          state.copyWith(
            orders: page.data,
            nextCursor: page.meta.nextCursor,
            hasMore: page.meta.hasMore,
            isLoading: false,
            isLoadingMore: false,
            error: null,
          ),
        );
        return;
      }

      if (!state.showArchive) {
        final pages = await Future.wait<PaginatedList<OrderModel>>(<
          Future<PaginatedList<OrderModel>>
        >[
          api.getAdminOrders(
            limit: 50,
            status: OrderStatus.pending,
            date: date,
            query: query,
          ),
          api.getAdminOrders(
            limit: 50,
            status: OrderStatus.preparing,
            date: date,
            query: query,
          ),
          api.getAdminOrders(
            limit: 50,
            status: OrderStatus.ready,
            date: date,
            query: query,
          ),
        ]);
        if (!ref.mounted || epoch != _fetchEpoch) {
          return;
        }

        _pendingCursor = pages[0].meta.hasMore ? pages[0].meta.nextCursor : null;
        _preparingCursor = pages[1].meta.hasMore
            ? pages[1].meta.nextCursor
            : null;
        _readyCursor = pages[2].meta.hasMore ? pages[2].meta.nextCursor : null;
        var merged = _mergeOrders(pages[0].data, pages[1].data);
        merged = _mergeOrders(merged, pages[2].data);
        final hasMore =
            _pendingCursor != null ||
            _preparingCursor != null ||
            _readyCursor != null;

        state = _withSortedBuckets(
          state.copyWith(
            orders: merged,
            nextCursor: null,
            hasMore: hasMore,
            isLoading: false,
            isLoadingMore: false,
            error: null,
          ),
        );
        return;
      }

      final pages = await Future.wait<PaginatedList<OrderModel>>(<
        Future<PaginatedList<OrderModel>>
      >[
        api.getAdminOrders(
          limit: 30,
          status: OrderStatus.delivered,
          date: date,
          query: query,
        ),
        api.getAdminOrders(
          limit: 30,
          status: OrderStatus.cancelled,
          date: date,
          query: query,
        ),
      ]);
      if (!ref.mounted || epoch != _fetchEpoch) {
        return;
      }

      _deliveredCursor = pages[0].meta.hasMore
          ? pages[0].meta.nextCursor
          : null;
      _cancelledCursor = pages[1].meta.hasMore
          ? pages[1].meta.nextCursor
          : null;
      final merged = _mergeOrders(pages[0].data, pages[1].data);
      final hasMore = _deliveredCursor != null || _cancelledCursor != null;

      state = _withSortedBuckets(
        state.copyWith(
          orders: merged,
          nextCursor: null,
          hasMore: hasMore,
          isLoading: false,
          isLoadingMore: false,
          error: null,
        ),
      );
    } on ApiException catch (err) {
      if (!ref.mounted || epoch != _fetchEpoch) {
        return;
      }
      state = state.copyWith(
        isLoading: false,
        isLoadingMore: false,
        error: _localizeError(err),
      );
    } catch (err) {
      if (!ref.mounted || epoch != _fetchEpoch) {
        return;
      }
      state = state.copyWith(
        isLoading: false,
        isLoadingMore: false,
        error: err.toString(),
      );
    }
  }

  Future<void> loadMore() async {
    if (!ref.mounted ||
        !state.hasMore ||
        state.isLoadingMore ||
        !ref.read(authProvider).isOperator) {
      return;
    }

    final epoch = _fetchEpoch;
    state = state.copyWith(isLoadingMore: true, error: null);
    final api = ref.read(apiClientProvider);
    final query = state.searchQuery.trim().isEmpty
        ? null
        : state.searchQuery.trim();
    final date = (state.dateFilter?.trim().isEmpty ?? true)
        ? null
        : state.dateFilter!.trim();

    try {
      if (state.statusFilter != null) {
        final cursor = state.nextCursor;
        if (cursor == null || cursor.isEmpty) {
          state = state.copyWith(hasMore: false, isLoadingMore: false);
          return;
        }
        final page = await api.getAdminOrders(
          limit: 30,
          cursor: cursor,
          status: state.statusFilter,
          date: date,
          query: query,
        );
        if (!ref.mounted || epoch != _fetchEpoch) {
          return;
        }
        final merged = _mergeOrders(state.orders, page.data);
        state = _withSortedBuckets(
          state.copyWith(
            orders: merged,
            nextCursor: page.meta.nextCursor,
            hasMore: page.meta.hasMore,
            isLoadingMore: false,
          ),
        );
        return;
      }

      final futures = <Future<PaginatedList<OrderModel>>>[];
      final targets = <OrderStatus>[];

      if (!state.showArchive) {
        if (_pendingCursor != null) {
          targets.add(OrderStatus.pending);
          futures.add(
            api.getAdminOrders(
              limit: 50,
              cursor: _pendingCursor,
              status: OrderStatus.pending,
              date: date,
              query: query,
            ),
          );
        }
        if (_preparingCursor != null) {
          targets.add(OrderStatus.preparing);
          futures.add(
            api.getAdminOrders(
              limit: 50,
              cursor: _preparingCursor,
              status: OrderStatus.preparing,
              date: date,
              query: query,
            ),
          );
        }
        if (_readyCursor != null) {
          targets.add(OrderStatus.ready);
          futures.add(
            api.getAdminOrders(
              limit: 50,
              cursor: _readyCursor,
              status: OrderStatus.ready,
              date: date,
              query: query,
            ),
          );
        }
      } else {
        if (_deliveredCursor != null) {
          targets.add(OrderStatus.delivered);
          futures.add(
            api.getAdminOrders(
              limit: 30,
              cursor: _deliveredCursor,
              status: OrderStatus.delivered,
              date: date,
              query: query,
            ),
          );
        }
        if (_cancelledCursor != null) {
          targets.add(OrderStatus.cancelled);
          futures.add(
            api.getAdminOrders(
              limit: 30,
              cursor: _cancelledCursor,
              status: OrderStatus.cancelled,
              date: date,
              query: query,
            ),
          );
        }
      }

      if (futures.isEmpty) {
        state = state.copyWith(hasMore: false, isLoadingMore: false);
        return;
      }

      final results = await Future.wait<PaginatedList<OrderModel>>(futures);
      if (!ref.mounted || epoch != _fetchEpoch) {
        return;
      }

      var merged = state.orders;
      for (var i = 0; i < targets.length; i++) {
        final page = results[i];
        merged = _mergeOrders(merged, page.data);
        final next = page.meta.hasMore ? page.meta.nextCursor : null;
        switch (targets[i]) {
          case OrderStatus.pending:
            _pendingCursor = next;
          case OrderStatus.preparing:
            _preparingCursor = next;
          case OrderStatus.ready:
            _readyCursor = next;
          case OrderStatus.delivered:
            _deliveredCursor = next;
          case OrderStatus.cancelled:
            _cancelledCursor = next;
        }
      }

      final hasMore = !state.showArchive
          ? (_pendingCursor != null ||
                _preparingCursor != null ||
                _readyCursor != null)
          : (_deliveredCursor != null || _cancelledCursor != null);

      state = _withSortedBuckets(
        state.copyWith(
          orders: merged,
          hasMore: hasMore,
          isLoadingMore: false,
        ),
      );
    } on ApiException catch (err) {
      if (!ref.mounted || epoch != _fetchEpoch) {
        return;
      }
      state = state.copyWith(isLoadingMore: false, error: _localizeError(err));
    } catch (err) {
      if (!ref.mounted || epoch != _fetchEpoch) {
        return;
      }
      state = state.copyWith(isLoadingMore: false, error: err.toString());
    }
  }

  Future<OrderModel> updateOrderStatus({
    required String orderId,
    required OrderStatus status,
    String? cancelReason,
  }) async {
    state = state.copyWith(
      isMutating: true,
      mutatingOrderId: orderId,
      error: null,
    );
    try {
      final updated = await ref
          .read(apiClientProvider)
          .updateOrderStatus(
            orderId: orderId,
            status: status,
            cancelReason: cancelReason,
          );
      if (!ref.mounted) {
        return updated;
      }
      final updatedList = _mergeOrders(state.orders, <OrderModel>[updated]);
      state = _withSortedBuckets(
        state.copyWith(
          orders: updatedList,
          isMutating: false,
          mutatingOrderId: null,
        ),
      );

      if (status == OrderStatus.cancelled) {
        unawaited(ref.read(catalogProvider.notifier).refreshBootstrap());
      }
      return updated;
    } on ApiException catch (err) {
      if (ref.mounted) {
        final msg = _localizeError(err);
        state = state.copyWith(
          isMutating: false,
          mutatingOrderId: null,
          error: msg,
        );
        ref.read(uiNoticeProvider.notifier).show(msg, isError: true);
      }
      rethrow;
    } catch (err) {
      if (ref.mounted) {
        state = state.copyWith(
          isMutating: false,
          mutatingOrderId: null,
          error: err.toString(),
        );
        ref.read(uiNoticeProvider.notifier).show(err.toString(), isError: true);
      }
      rethrow;
    }
  }

  List<OrderModel> _mergeOrders(
    List<OrderModel> current,
    List<OrderModel> incoming,
  ) {
    final map = <String, OrderModel>{
      for (final OrderModel o in current) o.id: o,
    };
    for (final o in incoming) {
      map[o.id] = o;
    }
    return map.values.toList(growable: false);
  }

  AdminKdsState _withSortedBuckets(AdminKdsState source) {
    final pending = <OrderModel>[];
    final preparing = <OrderModel>[];
    final ready = <OrderModel>[];
    final delivered = <OrderModel>[];
    final cancelled = <OrderModel>[];
    final archive = <OrderModel>[];

    for (final order in source.orders) {
      switch (order.status) {
        case OrderStatus.pending:
          pending.add(order);
        case OrderStatus.preparing:
          preparing.add(order);
        case OrderStatus.ready:
          ready.add(order);
        case OrderStatus.delivered:
          delivered.add(order);
          archive.add(order);
        case OrderStatus.cancelled:
          cancelled.add(order);
          archive.add(order);
      }
    }

    int compareAsc(OrderModel a, OrderModel b) {
      final cmp = a.createdAt.compareTo(b.createdAt);
      if (cmp != 0) {
        return cmp;
      }
      return a.pickupSequence.compareTo(b.pickupSequence);
    }

    int compareDesc(OrderModel a, OrderModel b) =>
        b.createdAt.compareTo(a.createdAt);

    pending.sort(compareAsc);
    preparing.sort(compareAsc);
    ready.sort(compareAsc);
    delivered.sort(compareDesc);
    cancelled.sort(compareDesc);
    archive.sort(compareDesc);

    return source.copyWith(
      pendingOrders: List<OrderModel>.unmodifiable(pending),
      preparingOrders: List<OrderModel>.unmodifiable(preparing),
      readyOrders: List<OrderModel>.unmodifiable(ready),
      deliveredOrders: List<OrderModel>.unmodifiable(delivered),
      cancelledOrders: List<OrderModel>.unmodifiable(cancelled),
      archiveOrders: List<OrderModel>.unmodifiable(archive),
    );
  }

  String _localizeError(ApiException err) {
    final lang = ref.read(appPreferencesProvider).locale.languageCode;
    final translations = ref.read(catalogProvider).translations;
    final cms = translations.map(
      (String k, TranslationPair v) =>
          MapEntry<String, Map<String, String>>(k, <String, String>{
            'en': v.en,
            'ar': v.ar,
          }),
    );
    return localizeApiError(
      err,
      EvaTranslator(langCode: lang, cmsTranslations: cms),
    );
  }
}

final adminKdsProvider = NotifierProvider<AdminKdsNotifier, AdminKdsState>(
  AdminKdsNotifier.new,
);

const Object _sentinel = Object();
