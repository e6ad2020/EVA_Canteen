import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart' hide TextDirection;
import 'package:material_ui/material_ui.dart';

import '../../core/localization/eva_i18n.dart';
import '../../core/models/domain_models.dart';
import '../../core/state/i18n_provider.dart';
import '../../design_system/eva_theme.dart';
import '../../design_system/widgets/eva_widgets.dart';
import '../auth/state/auth_provider.dart';
import '../catalog/state/catalog_provider.dart';
import 'state/admin_kds_provider.dart';

class AdminKdsView extends ConsumerStatefulWidget {
  const AdminKdsView({super.key});

  @override
  ConsumerState<AdminKdsView> createState() => _AdminKdsViewState();
}

class _AdminKdsViewState extends ConsumerState<AdminKdsView> {
  static final DateFormat _archiveDateBtnFmt = DateFormat('yyyy-MM-dd');

  OrderStatus _mobileStageTab = OrderStatus.pending;
  final TextEditingController _searchCtrl = TextEditingController();
  Timer? _searchDebounce;

  late final ValueNotifier<DateTime> _nowNotifier = ValueNotifier<DateTime>(
    DateTime.now(),
  );
  Timer? _clockTimer;

  @override
  void initState() {
    super.initState();
    _clockTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && !ref.read(adminKdsProvider).showArchive) {
        _nowNotifier.value = DateTime.now();
      }
    });
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _clockTimer?.cancel();
    _nowNotifier.dispose();
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _pickArchiveDate(String? currentDateStr) async {
    final now = DateTime.now();
    final initial = currentDateStr != null
        ? (DateTime.tryParse(currentDateStr) ?? now)
        : now;
    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime(2024, 1, 1),
      lastDate: now.add(const Duration(days: 1)),
    );
    if (picked != null && mounted) {
      final formatted = _archiveDateBtnFmt.format(picked);
      unawaited(
        ref.read(adminKdsProvider.notifier).setFilters(dateFilter: formatted),
      );
    }
  }

  void _onSearchChanged(String val) {
    _searchDebounce?.cancel();
    _searchDebounce = Timer(const Duration(milliseconds: 260), () {
      if (mounted) {
        unawaited(
          ref.read(adminKdsProvider.notifier).setFilters(searchQuery: val),
        );
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);
    final i18n = ref.watch(i18nProvider);
    final isAdmin = ref.watch(authProvider.select((AuthState s) => s.isAdmin));
    final isCanteenOpen = ref.watch(
      catalogProvider.select((CatalogState s) => s.settings.canteenOpen),
    );
    final kdsState = ref.watch(adminKdsProvider);
    final kdsNotifier = ref.read(adminKdsProvider.notifier);

    final pendingOrders = kdsState.pendingOrders;
    final preparingOrders = kdsState.preparingOrders;
    final readyOrders = kdsState.readyOrders;
    final archiveOrders = switch (kdsState.statusFilter) {
      OrderStatus.delivered => kdsState.deliveredOrders,
      OrderStatus.cancelled => kdsState.cancelledOrders,
      _ => kdsState.archiveOrders,
    };

    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final isKanbanWide = constraints.maxWidth >= 960;
        final isCompactHeader = constraints.maxWidth < 680;
        final selectedMobileTab = _mobileStageTab.isLive
            ? _mobileStageTab
            : OrderStatus.pending;

        final modeToggle = SegmentedButton<bool>(
          showSelectedIcon: false,
          segments: <ButtonSegment<bool>>[
            ButtonSegment<bool>(
              value: false,
              icon: const Icon(Icons.bolt_rounded, size: 16),
              label: Text(
                i18n.t('kds_today_toggle'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
            ButtonSegment<bool>(
              value: true,
              icon: const Icon(Icons.history_rounded, size: 16),
              label: Text(
                i18n.t('kds_archive_toggle'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
          selected: <bool>{kdsState.showArchive},
          onSelectionChanged: (Set<bool> sel) {
            unawaited(kdsNotifier.setShowArchive(sel.first));
          },
        );

        final searchField = TextField(
          controller: _searchCtrl,
          onChanged: _onSearchChanged,
          decoration: InputDecoration(
            hintText: i18n.t('kds_search_hint'),
            prefixIcon: const Icon(Icons.search_rounded, size: 20),
            suffixIcon: _searchCtrl.text.isNotEmpty
                ? IconButton(
                    onPressed: () {
                      _searchCtrl.clear();
                      _searchDebounce?.cancel();
                      unawaited(kdsNotifier.setFilters(searchQuery: ''));
                    },
                    icon: const Icon(Icons.close_rounded, size: 18),
                  )
                : null,
          ),
        );

        return EvaFloatingHeaderScaffold(
          initialHeaderHeight: isKanbanWide ? 118.0 : 186.0,
          headerBuilder: (BuildContext context, bool isScrolled) => EvaGlassBar(
            isScrolled: isScrolled,
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Expanded(
                      child: Text(
                        i18n.t('admin_kds_title'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.headlineSmall,
                      ),
                    ),
                    const SizedBox(width: 8),
                    IconButton(
                      tooltip: i18n.t('retry_cta'),
                      onPressed: kdsState.isLoading
                          ? null
                          : () => unawaited(kdsNotifier.refresh()),
                      icon: const Icon(Icons.refresh_rounded, size: 20),
                    ),
                    const SizedBox(width: 4),
                    InkWell(
                      borderRadius: BorderRadius.circular(999),
                      onTap: !isAdmin
                          ? null
                          : () {
                              unawaited(HapticFeedback.mediumImpact());
                              unawaited(
                                ref
                                    .read(catalogProvider.notifier)
                                    .toggleCanteenOpen(),
                              );
                            },
                      child: EvaStatusBadge(
                        label: isCanteenOpen
                            ? i18n.t('canteen_open_badge')
                            : i18n.t('canteen_closed_badge'),
                        background: isCanteenOpen
                            ? tokens.statusDeliveredBg
                            : tokens.statusClosedBg,
                        foreground: isCanteenOpen
                            ? tokens.statusDeliveredFg
                            : tokens.statusClosedFg,
                        pulsing: isCanteenOpen,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                if (isCompactHeader) ...<Widget>[
                  modeToggle,
                  const SizedBox(height: 8),
                  searchField,
                ] else
                  Row(
                    children: <Widget>[
                      modeToggle,
                      const SizedBox(width: 12),
                      Expanded(child: searchField),
                    ],
                  ),
                if (kdsState.showArchive) ...<Widget>[
                  const SizedBox(height: 10),
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: <Widget>[
                        OutlinedButton.icon(
                          onPressed: () =>
                              unawaited(_pickArchiveDate(kdsState.dateFilter)),
                          icon: const Icon(
                            Icons.calendar_today_rounded,
                            size: 15,
                          ),
                          label: Text(
                            kdsState.dateFilter ??
                                (i18n.isRtl ? 'كل التواريخ' : 'All dates'),
                          ),
                        ),
                        if (kdsState.dateFilter != null)
                          IconButton(
                            tooltip: i18n.isRtl ? 'مسح التاريخ' : 'Clear date',
                            onPressed: () => unawaited(
                              kdsNotifier.setFilters(dateFilter: null),
                            ),
                            icon: const Icon(Icons.filter_alt_off_rounded),
                          ),
                        const SizedBox(width: 8),
                        FilterChip(
                          selected: kdsState.statusFilter == null,
                          label: Text(i18n.t('all_categories')),
                          onSelected: (_) => unawaited(
                            kdsNotifier.setFilters(statusFilter: null),
                          ),
                        ),
                        const SizedBox(width: 6),
                        FilterChip(
                          selected:
                              kdsState.statusFilter == OrderStatus.delivered,
                          label: Text(i18n.t('status_delivered')),
                          onSelected: (_) => unawaited(
                            kdsNotifier.setFilters(
                              statusFilter: OrderStatus.delivered,
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        FilterChip(
                          selected:
                              kdsState.statusFilter == OrderStatus.cancelled,
                          label: Text(i18n.t('status_cancelled')),
                          onSelected: (_) => unawaited(
                            kdsNotifier.setFilters(
                              statusFilter: OrderStatus.cancelled,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
                if (!kdsState.showArchive && !isKanbanWide) ...<Widget>[
                  const SizedBox(height: 10),
                  SizedBox(
                    width: double.infinity,
                    child: SegmentedButton<OrderStatus>(
                      showSelectedIcon: false,
                      style: const ButtonStyle(
                        visualDensity: VisualDensity.compact,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        padding: WidgetStatePropertyAll<EdgeInsetsGeometry>(
                          EdgeInsets.symmetric(horizontal: 6, vertical: 8),
                        ),
                      ),
                      segments: <ButtonSegment<OrderStatus>>[
                        ButtonSegment<OrderStatus>(
                          value: OrderStatus.pending,
                          label: Text(
                            '${i18n.t('status_pending')} (${pendingOrders.length})',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        ButtonSegment<OrderStatus>(
                          value: OrderStatus.preparing,
                          label: Text(
                            '${i18n.t('status_preparing')} (${preparingOrders.length})',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        ButtonSegment<OrderStatus>(
                          value: OrderStatus.ready,
                          label: Text(
                            '${i18n.t('status_ready')} (${readyOrders.length})',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ],
                      selected: <OrderStatus>{selectedMobileTab},
                      onSelectionChanged: (Set<OrderStatus> sel) {
                        setState(() => _mobileStageTab = sel.first);
                      },
                    ),
                  ),
                ],
              ],
            ),
          ),
          bodyBuilder:
              (BuildContext context, double topClearance, _) =>
                  kdsState.showArchive
                  ? _buildArchiveList(
                      context,
                      archiveOrders,
                      kdsState,
                      i18n,
                      tokens,
                      topClearance,
                    )
                  : isKanbanWide
                  ? Padding(
                      padding: EdgeInsets.fromLTRB(
                        16,
                        topClearance + 8,
                        16,
                        16,
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: <Widget>[
                          Expanded(
                            child: _KdsStageColumn(
                              title: i18n.t('status_pending'),
                              count: pendingOrders.length,
                              headerBg: tokens.statusPendingBg,
                              headerFg: tokens.statusPendingFg,
                              icon: Icons.schedule_rounded,
                              orders: pendingOrders,
                              nowNotifier: _nowNotifier,
                              emptyLabel: i18n.t('kds_empty_column'),
                              hasMore: kdsState.hasMore,
                              isLoadingMore: kdsState.isLoadingMore,
                              loadMoreLabel: i18n.t('load_more_cta'),
                              onLoadMore: () =>
                                  unawaited(kdsNotifier.loadMore()),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: _KdsStageColumn(
                              title: i18n.t('status_preparing'),
                              count: preparingOrders.length,
                              headerBg: tokens.statusPreparingBg,
                              headerFg: tokens.statusPreparingFg,
                              icon: Icons.soup_kitchen_rounded,
                              orders: preparingOrders,
                              nowNotifier: _nowNotifier,
                              emptyLabel: i18n.t('kds_empty_column'),
                              hasMore: kdsState.hasMore,
                              isLoadingMore: kdsState.isLoadingMore,
                              loadMoreLabel: i18n.t('load_more_cta'),
                              onLoadMore: () =>
                                  unawaited(kdsNotifier.loadMore()),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: _KdsStageColumn(
                              title: i18n.t('status_ready'),
                              count: readyOrders.length,
                              headerBg: tokens.statusDeliveredBg,
                              headerFg: tokens.statusDeliveredFg,
                              icon: Icons.check_circle_rounded,
                              orders: readyOrders,
                              nowNotifier: _nowNotifier,
                              emptyLabel: i18n.t('kds_empty_column'),
                              hasMore: kdsState.hasMore,
                              isLoadingMore: kdsState.isLoadingMore,
                              loadMoreLabel: i18n.t('load_more_cta'),
                              onLoadMore: () =>
                                  unawaited(kdsNotifier.loadMore()),
                            ),
                          ),
                        ],
                      ),
                    )
                  : _buildMobileStageList(
                      switch (selectedMobileTab) {
                        OrderStatus.preparing => preparingOrders,
                        OrderStatus.ready => readyOrders,
                        _ => pendingOrders,
                      },
                      kdsState,
                      i18n,
                      tokens,
                      topClearance,
                    ),
        );
      },
    );
  }

  Widget _buildMobileStageList(
    List<OrderModel> orders,
    AdminKdsState kdsState,
    EvaTranslator i18n,
    EvaTokens tokens,
    double topClearance,
  ) {
    final navClearance = EvaFloatingNavBar.bottomClearance(context);
    if (kdsState.isLoading && orders.isEmpty) {
      return Padding(
        padding: EdgeInsets.only(top: topClearance, bottom: navClearance),
        child: const Center(child: CircularProgressIndicator()),
      );
    }

    if (orders.isEmpty) {
      return Padding(
        padding: EdgeInsets.only(top: topClearance, bottom: navClearance),
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              Icon(
                Icons.inbox_rounded,
                size: 48,
                color: tokens.textSecondary.withValues(alpha: 0.45),
              ),
              const SizedBox(height: 10),
              Text(
                i18n.t('kds_empty_column'),
                style: Theme.of(
                  context,
                ).textTheme.titleMedium?.copyWith(color: tokens.textSecondary),
              ),
            ],
          ),
        ),
      );
    }

    return ListView.separated(
      padding: EdgeInsets.fromLTRB(
        16,
        topClearance + 8,
        16,
        20 + navClearance,
      ),
      itemCount: orders.length + (kdsState.hasMore ? 1 : 0),
      separatorBuilder: (_, _) => const SizedBox(height: 12),
      itemBuilder: (BuildContext context, int idx) {
        if (idx >= orders.length) {
          return Center(
            child: kdsState.isLoadingMore
                ? const CircularProgressIndicator()
                : OutlinedButton(
                    onPressed: () =>
                        unawaited(ref.read(adminKdsProvider.notifier).loadMore()),
                    child: Text(i18n.t('load_more_cta')),
                  ),
          );
        }
        return _KdsTicketCard(
          key: ValueKey<String>('kds_mobile_${orders[idx].id}'),
          order: orders[idx],
          nowNotifier: _nowNotifier,
          showFullDate: false,
        );
      },
    );
  }

  Widget _buildArchiveList(
    BuildContext context,
    List<OrderModel> orders,
    AdminKdsState kdsState,
    EvaTranslator i18n,
    EvaTokens tokens,
    double topClearance,
  ) {
    final navClearance = EvaFloatingNavBar.bottomClearance(context);
    if (kdsState.isLoading && orders.isEmpty) {
      return Padding(
        padding: EdgeInsets.only(top: topClearance, bottom: navClearance),
        child: const Center(child: CircularProgressIndicator()),
      );
    }

    if (orders.isEmpty) {
      return Padding(
        padding: EdgeInsets.only(top: topClearance, bottom: navClearance),
        child: Center(
          child: Text(
            i18n.t('no_orders_yet'),
            style: Theme.of(
              context,
            ).textTheme.titleMedium?.copyWith(color: tokens.textSecondary),
          ),
        ),
      );
    }

    return ListView.separated(
      padding: EdgeInsets.fromLTRB(
        20,
        topClearance + 10,
        20,
        24 + navClearance,
      ),
      itemCount: orders.length + (kdsState.hasMore ? 1 : 0),
      separatorBuilder: (_, _) => const SizedBox(height: 12),
      itemBuilder: (BuildContext context, int idx) {
        if (idx >= orders.length) {
          return Center(
            child: kdsState.isLoadingMore
                ? const CircularProgressIndicator()
                : OutlinedButton(
                    onPressed: () =>
                        unawaited(ref.read(adminKdsProvider.notifier).loadMore()),
                    child: Text(i18n.t('load_more_cta')),
                  ),
          );
        }
        return Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 820),
            child: _KdsTicketCard(
              key: ValueKey<String>('kds_archive_${orders[idx].id}'),
              order: orders[idx],
              nowNotifier: _nowNotifier,
              showFullDate: true,
            ),
          ),
        );
      },
    );
  }
}

class _KdsStageColumn extends StatelessWidget {
  const _KdsStageColumn({
    required this.title,
    required this.count,
    required this.headerBg,
    required this.headerFg,
    required this.icon,
    required this.orders,
    required this.nowNotifier,
    required this.emptyLabel,
    required this.hasMore,
    required this.isLoadingMore,
    required this.loadMoreLabel,
    required this.onLoadMore,
  });

  final String title;
  final int count;
  final Color headerBg;
  final Color headerFg;
  final IconData icon;
  final List<OrderModel> orders;
  final ValueNotifier<DateTime> nowNotifier;
  final String emptyLabel;
  final bool hasMore;
  final bool isLoadingMore;
  final String loadMoreLabel;
  final VoidCallback onLoadMore;

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);
    return Container(
      decoration: BoxDecoration(
        color: tokens.surfaceSubtle.withValues(alpha: 0.65),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: tokens.borderSubtle),
      ),
      child: Column(
        children: <Widget>[
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            decoration: BoxDecoration(
              color: headerBg,
              borderRadius: const BorderRadius.vertical(
                top: Radius.circular(17),
              ),
            ),
            child: Row(
              children: <Widget>[
                Icon(icon, size: 18, color: headerFg),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(
                      context,
                    ).textTheme.titleMedium?.copyWith(color: headerFg),
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 9,
                    vertical: 2,
                  ),
                  decoration: BoxDecoration(
                    color: headerFg.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    '$count',
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      color: headerFg,
                      fontWeight: FontWeight.w700,
                      fontFeatures: EvaThemeBuilder.tabularNums,
                    ),
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: orders.isEmpty
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.all(20),
                      child: Text(
                        emptyLabel,
                        textAlign: TextAlign.center,
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          color: tokens.textSecondary,
                        ),
                      ),
                    ),
                  )
                : ListView.separated(
                    padding: const EdgeInsets.all(12),
                    itemCount: orders.length + (hasMore ? 1 : 0),
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (BuildContext context, int idx) {
                      if (idx >= orders.length) {
                        return Center(
                          child: isLoadingMore
                              ? const CircularProgressIndicator()
                              : TextButton(
                                  onPressed: onLoadMore,
                                  child: Text(loadMoreLabel),
                                ),
                        );
                      }
                      return _KdsTicketCard(
                        key: ValueKey<String>('kds_col_${orders[idx].id}'),
                        order: orders[idx],
                        nowNotifier: nowNotifier,
                        showFullDate: false,
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}

String formatKdsElapsedDuration(Duration duration) {
  final safeSecs = duration.isNegative ? 0 : duration.inSeconds;
  final hours = safeSecs ~/ 3600;
  final mins = (safeSecs % 3600) ~/ 60;
  final secs = safeSecs % 60;
  final secsPadded = secs.toString().padLeft(2, '0');
  if (hours > 0) {
    final minsPadded = mins.toString().padLeft(2, '0');
    return '$hours:$minsPadded:$secsPadded';
  }
  return '$mins:$secsPadded';
}

class _KdsElapsedTimerPill extends StatelessWidget {
  const _KdsElapsedTimerPill({
    required this.orderTimestamp,
    required this.nowNotifier,
  });

  final DateTime orderTimestamp;
  final ValueNotifier<DateTime> nowNotifier;

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);
    return ValueListenableBuilder<DateTime>(
      valueListenable: nowNotifier,
      builder: (BuildContext context, DateTime now, _) {
        final elapsed = now.difference(orderTimestamp);
        final isOverdue = elapsed.inMinutes >= 5;
        return Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
          decoration: BoxDecoration(
            color: isOverdue ? tokens.statusClosedBg : tokens.surfaceSubtle,
            borderRadius: BorderRadius.circular(999),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              Icon(
                Icons.timer_outlined,
                size: 13,
                color: isOverdue ? tokens.statusClosedFg : tokens.textSecondary,
              ),
              const SizedBox(width: 4),
              Text(
                formatKdsElapsedDuration(elapsed),
                textDirection: TextDirection.ltr,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: isOverdue ? tokens.statusClosedFg : tokens.textPrimary,
                  fontWeight: FontWeight.w700,
                  fontFeatures: EvaThemeBuilder.tabularNums,
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _KdsTicketCard extends ConsumerWidget {
  const _KdsTicketCard({
    super.key,
    required this.order,
    required this.nowNotifier,
    required this.showFullDate,
  });

  static final DateFormat _fullDateFmt = DateFormat('yyyy-MM-dd • HH:mm');
  static final DateFormat _shortTimeFmt = DateFormat('HH:mm');

  final OrderModel order;
  final ValueNotifier<DateTime> nowNotifier;
  final bool showFullDate;

  String _paymentLabel(EvaTranslator i18n, PaymentMethod method) {
    return switch (method) {
      PaymentMethod.card => i18n.t('payment_card'),
      PaymentMethod.wallet => i18n.t('payment_wallet'),
      PaymentMethod.cash => i18n.t('payment_cash'),
    };
  }

  IconData _paymentIcon(PaymentMethod method) {
    return switch (method) {
      PaymentMethod.card => Icons.credit_card_rounded,
      PaymentMethod.wallet => Icons.account_balance_wallet_rounded,
      PaymentMethod.cash => Icons.payments_outlined,
    };
  }

  Future<void> _promptAndCancelOrder(
    BuildContext context,
    WidgetRef ref,
  ) async {
    final i18n = ref.read(i18nProvider);
    final reason = await showDialog<String?>(
      context: context,
      builder: (BuildContext dialogContext) {
        return _KdsCancelOrderDialog(
          title: i18n.t('cancel_order_confirm_title'),
          body: i18n.t('cancel_order_confirm_body'),
          reasonHint: i18n.t('cancel_order_reason_hint'),
          dismissLabel: i18n.t('cancel_cta'),
          confirmLabel: i18n.t('cancel_order_cta'),
        );
      },
    );

    if (reason == null || !context.mounted) {
      return;
    }

    try {
      await ref
          .read(adminKdsProvider.notifier)
          .updateOrderStatus(
            orderId: order.id,
            status: OrderStatus.cancelled,
            cancelReason: reason.isEmpty ? null : reason,
          );
    } catch (_) {
      // Handled by uiNoticeProvider.
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tokens = EvaTokens.of(context);
    final i18n = ref.watch(i18nProvider);
    final notifier = ref.read(adminKdsProvider.notifier);
    final isMutating = ref.watch(
      adminKdsProvider.select(
        (AdminKdsState s) => s.isMutating && s.mutatingOrderId == order.id,
      ),
    );

    final createdAt = order.createdDateTime ?? DateTime.now();
    final isLiveActiveTicket = order.status.isLive;
    final timeFormatted = showFullDate
        ? _fullDateFmt.format(createdAt.toLocal())
        : _shortTimeFmt.format(createdAt.toLocal());

    final cardContent = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Row(
          children: <Widget>[
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 112),
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 8,
                  vertical: 3,
                ),
                decoration: BoxDecoration(
                  color: tokens.brandSoftBg,
                  borderRadius: BorderRadius.circular(8),
                ),
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: AlignmentDirectional.centerStart,
                  child: Text(
                    order.pickupCode,
                    maxLines: 1,
                    softWrap: false,
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      color: tokens.brandPrimary,
                      fontWeight: FontWeight.w800,
                      fontFeatures: EvaThemeBuilder.tabularNums,
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                timeFormatted,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  fontFeatures: EvaThemeBuilder.tabularNums,
                ),
              ),
            ),
            const SizedBox(width: 4),
            if (!showFullDate && isLiveActiveTicket)
              _KdsElapsedTimerPill(
                orderTimestamp: createdAt,
                nowNotifier: nowNotifier,
              )
            else if (showFullDate || order.status.isTerminal)
              EvaStatusBadge.forOrderStatus(
                context: context,
                status: order.status,
                label: i18n.t('status_${order.status.name}'),
              ),
            if (isLiveActiveTicket) ...<Widget>[
              const SizedBox(width: 2),
              PopupMenuButton<OrderStatus>(
                tooltip: i18n.t('edit_button'),
                enabled: !isMutating,
                padding: EdgeInsets.zero,
                style: IconButton.styleFrom(
                  minimumSize: const Size(28, 32),
                  fixedSize: const Size(28, 32),
                  padding: EdgeInsets.zero,
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                icon: Icon(
                  Icons.more_vert_rounded,
                  size: 18,
                  color: tokens.textSecondary,
                ),
                onSelected: (OrderStatus next) {
                  unawaited(HapticFeedback.selectionClick());
                  if (next == OrderStatus.cancelled) {
                    unawaited(_promptAndCancelOrder(context, ref));
                  } else {
                    unawaited(
                      notifier.updateOrderStatus(
                        orderId: order.id,
                        status: next,
                      ),
                    );
                  }
                },
                itemBuilder: (BuildContext context) =>
                    <PopupMenuEntry<OrderStatus>>[
                      if (order.status == OrderStatus.pending)
                        PopupMenuItem<OrderStatus>(
                          value: OrderStatus.preparing,
                          child: Text(i18n.t('status_preparing')),
                        ),
                      if (order.status == OrderStatus.preparing)
                        PopupMenuItem<OrderStatus>(
                          value: OrderStatus.ready,
                          child: Text(i18n.t('status_ready')),
                        ),
                      if (order.status == OrderStatus.ready)
                        PopupMenuItem<OrderStatus>(
                          value: OrderStatus.delivered,
                          child: Text(i18n.t('status_delivered')),
                        ),
                      PopupMenuItem<OrderStatus>(
                        value: OrderStatus.cancelled,
                        child: Text(
                          i18n.t('cancel_order_cta'),
                          style: TextStyle(color: tokens.statusClosedFg),
                        ),
                      ),
                    ],
              ),
            ],
          ],
        ),
        const SizedBox(height: 4),
        Text(
          order.orderNumber,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            color: tokens.textSecondary,
            fontFeatures: EvaThemeBuilder.tabularNums,
          ),
        ),
        const SizedBox(height: 8),
        Row(
          children: <Widget>[
            EvaAvatar(
              profilePic: order.userProfilePic ?? 'pic2',
              radius: 14,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                order.userEmail ?? i18n.t('guest_mode_short'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: tokens.textPrimary,
                ),
              ),
            ),
            Container(
              padding: const EdgeInsets.symmetric(
                horizontal: 8,
                vertical: 3,
              ),
              decoration: BoxDecoration(
                color: tokens.surfaceSubtle,
                borderRadius: BorderRadius.circular(6),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  Icon(
                    _paymentIcon(order.paymentMethod),
                    size: 13,
                    color: tokens.textSecondary,
                  ),
                  const SizedBox(width: 4),
                  Text(
                    _paymentLabel(i18n, order.paymentMethod),
                    style: Theme.of(context).textTheme.labelSmall,
                  ),
                ],
              ),
            ),
          ],
        ),
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: Divider(height: 1, color: tokens.borderSubtle),
        ),
        for (final line in order.regularItems)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: <Widget>[
                Container(
                  width: 26,
                  height: 24,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: tokens.brandSoftBg,
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    '${line.quantity}×',
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      color: tokens.brandPrimary,
                      fontWeight: FontWeight.w700,
                      fontFeatures: EvaThemeBuilder.tabularNums,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    i18n.t(line.nameKey),
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                Text(
                  i18n.formatPrice(line.unitPrice * line.quantity),
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    fontFeatures: EvaThemeBuilder.tabularNums,
                  ),
                ),
              ],
            ),
          ),
        for (final disc in order.discountItems)
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Row(
              children: <Widget>[
                Icon(
                  Icons.local_offer_rounded,
                  size: 13,
                  color: tokens.statusDeliveredFg,
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    i18n.t(disc.nameKey),
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: tokens.statusDeliveredFg,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                Text(
                  '-${i18n.formatPrice(disc.unitPrice.abs())}',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: tokens.statusDeliveredFg,
                    fontWeight: FontWeight.w700,
                    fontFeatures: EvaThemeBuilder.tabularNums,
                  ),
                ),
              ],
            ),
          ),
        if (order.status == OrderStatus.cancelled &&
            order.cancelReason != null &&
            order.cancelReason!.trim().isNotEmpty) ...<Widget>[
          const SizedBox(height: 6),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            decoration: BoxDecoration(
              color: tokens.statusClosedBg,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              order.cancelReason!.trim(),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: tokens.statusClosedFg,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
        const SizedBox(height: 8),
        Row(
          children: <Widget>[
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  i18n.t('total_label'),
                  style: Theme.of(context).textTheme.labelSmall,
                ),
                Text(
                  i18n.formatPrice(order.totalAmount),
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                    fontFeatures: EvaThemeBuilder.tabularNums,
                  ),
                ),
              ],
            ),
            const SizedBox(width: 12),
            Expanded(
              child: switch (order.status) {
                OrderStatus.pending => Row(
                  children: <Widget>[
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: isMutating
                            ? null
                            : () {
                                unawaited(HapticFeedback.mediumImpact());
                                unawaited(
                                  notifier.updateOrderStatus(
                                    orderId: order.id,
                                    status: OrderStatus.preparing,
                                  ),
                                );
                              },
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 42),
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                        ),
                        icon: const Icon(Icons.soup_kitchen_rounded, size: 17),
                        label: Text(
                          i18n.t('kds_start_preparing'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    IconButton.outlined(
                      tooltip: i18n.t('cancel_order_cta'),
                      onPressed: isMutating
                          ? null
                          : () => unawaited(_promptAndCancelOrder(context, ref)),
                      style: IconButton.styleFrom(
                        minimumSize: const Size(42, 42),
                        fixedSize: const Size(42, 42),
                        padding: EdgeInsets.zero,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      icon: Icon(
                        Icons.cancel_outlined,
                        size: 18,
                        color: tokens.statusClosedFg,
                      ),
                    ),
                  ],
                ),
                OrderStatus.preparing => Row(
                  children: <Widget>[
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: isMutating
                            ? null
                            : () {
                                unawaited(HapticFeedback.heavyImpact());
                                unawaited(
                                  notifier.updateOrderStatus(
                                    orderId: order.id,
                                    status: OrderStatus.ready,
                                  ),
                                );
                              },
                        style: FilledButton.styleFrom(
                          backgroundColor: tokens.statusDeliveredFg,
                          foregroundColor: Colors.white,
                          minimumSize: const Size(0, 42),
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                        ),
                        icon: const Icon(Icons.check_circle_rounded, size: 17),
                        label: Text(
                          i18n.t('kds_mark_ready'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    IconButton.outlined(
                      tooltip: i18n.t('cancel_order_cta'),
                      onPressed: isMutating
                          ? null
                          : () => unawaited(_promptAndCancelOrder(context, ref)),
                      style: IconButton.styleFrom(
                        minimumSize: const Size(42, 42),
                        fixedSize: const Size(42, 42),
                        padding: EdgeInsets.zero,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      icon: Icon(
                        Icons.cancel_outlined,
                        size: 18,
                        color: tokens.statusClosedFg,
                      ),
                    ),
                  ],
                ),
                OrderStatus.ready => Row(
                  children: <Widget>[
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: isMutating
                            ? null
                            : () {
                                unawaited(HapticFeedback.heavyImpact());
                                unawaited(
                                  notifier.updateOrderStatus(
                                    orderId: order.id,
                                    status: OrderStatus.delivered,
                                  ),
                                );
                              },
                        style: FilledButton.styleFrom(
                          backgroundColor: tokens.brandPrimary,
                          foregroundColor: tokens.brandOnPrimary,
                          minimumSize: const Size(0, 42),
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                        ),
                        icon: const Icon(Icons.done_all_rounded, size: 17),
                        label: Text(
                          i18n.t('kds_mark_delivered'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    IconButton.outlined(
                      tooltip: i18n.t('cancel_order_cta'),
                      onPressed: isMutating
                          ? null
                          : () => unawaited(_promptAndCancelOrder(context, ref)),
                      style: IconButton.styleFrom(
                        minimumSize: const Size(42, 42),
                        fixedSize: const Size(42, 42),
                        padding: EdgeInsets.zero,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      icon: Icon(
                        Icons.cancel_outlined,
                        size: 18,
                        color: tokens.statusClosedFg,
                      ),
                    ),
                  ],
                ),
                OrderStatus.delivered || OrderStatus.cancelled => Align(
                  alignment: AlignmentDirectional.centerEnd,
                  child: EvaStatusBadge.forOrderStatus(
                    context: context,
                    status: order.status,
                    label: i18n.t('status_${order.status.name}'),
                  ),
                ),
              },
            ),
          ],
        ),
      ],
    );

    if (!isLiveActiveTicket) {
      return RepaintBoundary(
        child: EvaSurfaceCard(
          borderRadius: 14,
          borderColor: tokens.borderSubtle,
          borderWidth: tokens.borderWidth,
          padding: const EdgeInsets.all(14),
          child: cardContent,
        ),
      );
    }

    return RepaintBoundary(
      child: ValueListenableBuilder<DateTime>(
        valueListenable: nowNotifier,
        child: cardContent,
        builder: (BuildContext context, DateTime now, Widget? child) {
          final isReadyTicket = order.status == OrderStatus.ready;
          final isOverdue =
              !isReadyTicket && now.difference(createdAt).inMinutes >= 5;
          return EvaSurfaceCard(
            borderRadius: 14,
            borderColor: isReadyTicket
                ? tokens.statusDeliveredFg.withValues(alpha: 0.65)
                : (isOverdue ? tokens.accentAppetite : tokens.borderSubtle),
            borderWidth: isReadyTicket
                ? 1.5
                : (isOverdue ? 1.8 : tokens.borderWidth),
            padding: const EdgeInsets.all(14),
            child: child!,
          );
        },
      ),
    );
  }
}

class _KdsCancelOrderDialog extends StatefulWidget {
  const _KdsCancelOrderDialog({
    required this.title,
    required this.body,
    required this.reasonHint,
    required this.dismissLabel,
    required this.confirmLabel,
  });

  final String title;
  final String body;
  final String reasonHint;
  final String dismissLabel;
  final String confirmLabel;

  @override
  State<_KdsCancelOrderDialog> createState() => _KdsCancelOrderDialogState();
}

class _KdsCancelOrderDialogState extends State<_KdsCancelOrderDialog> {
  final TextEditingController _reasonCtrl = TextEditingController();

  @override
  void dispose() {
    _reasonCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);
    return AlertDialog(
      title: Text(widget.title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Text(widget.body),
          const SizedBox(height: 12),
          TextField(
            controller: _reasonCtrl,
            maxLines: 2,
            decoration: InputDecoration(hintText: widget.reasonHint),
          ),
        ],
      ),
      actions: <Widget>[
        TextButton(
          onPressed: () => Navigator.of(context).pop(null),
          child: Text(widget.dismissLabel),
        ),
        FilledButton(
          style: FilledButton.styleFrom(
            backgroundColor: tokens.statusClosedFg,
          ),
          onPressed: () => Navigator.of(context).pop(_reasonCtrl.text.trim()),
          child: Text(widget.confirmLabel),
        ),
      ],
    );
  }
}
