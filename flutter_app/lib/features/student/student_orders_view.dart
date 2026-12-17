import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/models/domain_models.dart';
import '../../core/state/i18n_provider.dart';
import '../../design_system/eva_theme.dart';
import '../../design_system/widgets/eva_widgets.dart';
import '../auth/state/auth_provider.dart';
import '../catalog/state/catalog_provider.dart';
import 'state/cart_provider.dart';
import 'state/student_orders_provider.dart';

class StudentOrdersView extends ConsumerWidget {
  const StudentOrdersView({super.key, this.highlightedOrderId});

  final String? highlightedOrderId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tokens = EvaTokens.of(context);
    final i18n = ref.watch(i18nProvider);
    final user = ref.watch(authProvider.select((AuthState s) => s.user));
    final ordersState = ref.watch(studentOrdersProvider);
    final myOrders = ordersState.orders;

    final navClearance = EvaFloatingNavBar.bottomClearance(context);

    if (user == null && myOrders.isEmpty) {
      return Center(
        child: Padding(
          padding: EdgeInsets.fromLTRB(24, 24, 24, 24 + navClearance),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: EvaSurfaceCard(
              padding: const EdgeInsets.all(28),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  Icon(
                    Icons.confirmation_number_outlined,
                    size: 52,
                    color: tokens.brandPrimary,
                  ),
                  const SizedBox(height: 16),
                  Text(
                    i18n.t('live_pickup_pass'),
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.headlineSmall,
                  ),
                  const SizedBox(height: 8),
                  Text(
                    i18n.t('welcome_subtitle'),
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: tokens.textSecondary,
                    ),
                  ),
                  const SizedBox(height: 20),
                  FilledButton.icon(
                    onPressed: () => context.go('/welcome'),
                    icon: const Icon(Icons.login_rounded),
                    label: Text(i18n.t('sign_in_tab')),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    OrderModel? pinnedOrder;
    final targetId = highlightedOrderId?.trim();
    if (targetId != null && targetId.isNotEmpty) {
      for (final o in myOrders) {
        if (o.id == targetId) {
          pinnedOrder = o;
          break;
        }
      }
    }
    OrderModel? activeOrder;
    for (final o in myOrders) {
      if (o.status.isLive) {
        activeOrder = o;
        break;
      }
    }
    final displayActiveOrder = pinnedOrder ?? activeOrder;

    final pastOrders = myOrders
        .where(
          (OrderModel o) =>
              displayActiveOrder == null || o.id != displayActiveOrder.id,
        )
        .toList(growable: false);

    if (displayActiveOrder == null && pastOrders.isEmpty) {
      return Center(
        child: Padding(
          padding: EdgeInsets.fromLTRB(24, 24, 24, 24 + navClearance),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 380),
            child: EvaSurfaceCard(
              padding: const EdgeInsets.all(28),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    Icons.receipt_long_outlined,
                    size: 52,
                    color: tokens.textSecondary.withValues(alpha: 0.55),
                  ),
                  const SizedBox(height: 14),
                  Text(
                    i18n.t('no_orders_yet'),
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  const SizedBox(height: 16),
                  OutlinedButton.icon(
                    onPressed: () => context.go('/menu'),
                    icon: const Icon(Icons.restaurant_menu_rounded, size: 18),
                    label: Text(i18n.t('nav_menu')),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    return EvaFloatingHeaderScaffold(
      initialHeaderHeight: 66.0,
      headerBuilder: (context, isScrolled) => EvaGlassBar(
        isScrolled: isScrolled,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Row(
          children: [
            Expanded(
              child: Text(
                i18n.t('nav_orders'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.headlineSmall,
              ),
            ),
          ],
        ),
      ),
      bodyBuilder: (context, topClearance, _) => CustomScrollView(
        slivers: [
          SliverPadding(
            padding: EdgeInsets.fromLTRB(16, topClearance + 8, 16, 0),
            sliver: SliverToBoxAdapter(
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 720),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (displayActiveOrder != null) ...[
                        EvaReveal(
                          index: 0,
                          child: _LivePickupPassCard(order: displayActiveOrder),
                        ),
                        const SizedBox(height: 24),
                      ],
                      if (pastOrders.isNotEmpty) ...[
                        Text(
                          i18n.t('past_orders_title'),
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                        const SizedBox(height: 12),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
          if (pastOrders.isNotEmpty)
            SliverPadding(
              padding: EdgeInsets.fromLTRB(16, 0, 16, 28 + navClearance),
              sliver: SliverList.builder(
                itemCount:
                    pastOrders.length + (ordersState.hasMore ? 1 : 0),
                itemBuilder: (BuildContext context, int idx) {
                  if (idx >= pastOrders.length) {
                    return Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Center(
                        child: ordersState.isLoadingMore
                            ? const CircularProgressIndicator()
                            : OutlinedButton(
                                onPressed: () => unawaited(
                                  ref
                                      .read(studentOrdersProvider.notifier)
                                      .loadMore(),
                                ),
                                child: Text(i18n.t('load_more_cta')),
                              ),
                      ),
                    );
                  }
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 720),
                        child: EvaReveal(
                          index: (idx + 1).clamp(1, 8),
                          child: _PastOrderHistoryCard(order: pastOrders[idx]),
                        ),
                      ),
                    ),
                  );
                },
              ),
            )
          else
            SliverToBoxAdapter(
              child: SizedBox(height: 28 + navClearance),
            ),
        ],
      ),
    );
  }
}

class _LivePickupPassCard extends ConsumerWidget {
  const _LivePickupPassCard({required this.order});

  final OrderModel order;

  Future<void> _confirmAndCancel(
    BuildContext context,
    WidgetRef ref,
  ) async {
    final i18n = ref.read(i18nProvider);
    final reason = await showDialog<String?>(
      context: context,
      builder: (BuildContext dialogContext) {
        return _CancelOrderDialog(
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
      final cancelled = await ref
          .read(studentOrdersProvider.notifier)
          .cancelOrder(order.id, reason: reason.isEmpty ? null : reason);
      if (!context.mounted) {
        return;
      }
      final toastMsg = cancelled.paymentMethod == PaymentMethod.wallet
          ? i18n.t('order_cancelled_refund_toast')
          : i18n.t('order_cancelled_toast');
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(toastMsg)),
      );
    } catch (_) {
      // Error already localized via uiNoticeProvider.
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tokens = EvaTokens.of(context);
    final i18n = ref.watch(i18nProvider);
    final user = ref.watch(authProvider.select((AuthState a) => a.user));
    final isMutating = ref.watch(
      studentOrdersProvider.select((StudentOrdersState s) => s.isMutating),
    );
    final stepIndex = switch (order.status) {
      OrderStatus.pending => 0,
      OrderStatus.preparing => 1,
      OrderStatus.ready => 2,
      OrderStatus.delivered => 3,
      OrderStatus.cancelled => -1,
    };

    final isReady = order.status == OrderStatus.ready;
    final headerBg = isReady ? tokens.statusDeliveredBg : tokens.brandSoftBg;
    final headerDivider = isReady
        ? tokens.statusDeliveredFg.withValues(alpha: 0.14)
        : tokens.brandPrimary.withValues(alpha: 0.12);

    return RepaintBoundary(
      child: EvaSurfaceCard(
        key: const ValueKey('live_pickup_pass_card'),
        borderRadius: 22,
        clipBehavior: Clip.antiAlias,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 13),
              decoration: BoxDecoration(
                color: headerBg,
                border: Border(
                  bottom: BorderSide(color: headerDivider, width: 1),
                ),
              ),
              child: Row(
                children: <Widget>[
                  Icon(
                    isReady
                        ? Icons.celebration_rounded
                        : Icons.confirmation_number_rounded,
                    color: isReady
                        ? tokens.statusDeliveredFg
                        : tokens.brandPrimary,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      i18n.t('live_pickup_pass'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        color: isReady
                            ? tokens.statusDeliveredFg
                            : tokens.brandPrimary,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  EvaStatusBadge.forOrderStatus(
                    context: context,
                    status: order.status,
                    label: i18n.t('status_${order.status.name}'),
                  ),
                ],
              ),
            ),
          Padding(
            padding: const EdgeInsets.all(22),
            child: Column(
              children: <Widget>[
                AnimatedSwitcher(
                  duration: const Duration(milliseconds: 220),
                  child: SizedBox(
                    key: ValueKey<String>(order.pickupCode),
                    width: double.infinity,
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.center,
                      child: Text(
                        order.pickupCode,
                        maxLines: 1,
                        softWrap: false,
                        textAlign: TextAlign.center,
                        style: Theme.of(context).textTheme.displayMedium
                            ?.copyWith(
                              fontSize: 48,
                              color: tokens.textPrimary,
                              fontFeatures: EvaThemeBuilder.tabularNums,
                            ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 4),
                SizedBox(
                  width: double.infinity,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.center,
                    child: Text(
                      order.orderNumber,
                      maxLines: 1,
                      softWrap: false,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.labelMedium?.copyWith(
                        color: tokens.textSecondary,
                        letterSpacing: 0.6,
                        fontFeatures: EvaThemeBuilder.tabularNums,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                EvaPickupBarcodeBar(orderId: order.id),
                const SizedBox(height: 10),
                Text(
                  i18n.t('pickup_counter_hint'),
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                const SizedBox(height: 22),
                _OrderStageProgress(
                  currentIndex: stepIndex,
                  labels: <String>[
                    i18n.t('status_pending'),
                    i18n.t('status_preparing'),
                    i18n.t('status_ready'),
                    i18n.t('status_delivered'),
                  ],
                ),
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 18),
                  child: Divider(height: 1),
                ),
                for (final item in order.regularItems)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: <Widget>[
                        Expanded(
                          child: Text(
                            '${item.quantity}× ${i18n.t(item.nameKey)}',
                            style: Theme.of(context).textTheme.bodyMedium,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Text(
                          i18n.formatPrice(item.unitPrice * item.quantity),
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(
                                fontFeatures: EvaThemeBuilder.tabularNums,
                              ),
                        ),
                      ],
                    ),
                  ),
                for (final disc in order.discountItems)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 7),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: <Widget>[
                        Expanded(
                          child: Text(
                            i18n.t(disc.nameKey),
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(color: tokens.statusDeliveredFg),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Text(
                          '-${i18n.formatPrice(disc.unitPrice.abs())}',
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(
                                color: tokens.statusDeliveredFg,
                                fontFeatures: EvaThemeBuilder.tabularNums,
                              ),
                        ),
                      ],
                    ),
                  ),
                const SizedBox(height: 6),
                Row(
                  children: <Widget>[
                    Expanded(
                      child: Text(
                        '${i18n.t('total_label')} (${i18n.t('payment_${order.paymentMethod.apiValue}')})',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      i18n.formatPrice(order.totalAmount),
                      style: Theme.of(context).textTheme.titleLarge?.copyWith(
                        color: tokens.brandPrimary,
                        fontFeatures: EvaThemeBuilder.tabularNums,
                      ),
                    ),
                  ],
                ),
                if (user != null && order.status == OrderStatus.pending) ...<Widget>[
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: isMutating
                          ? null
                          : () => unawaited(_confirmAndCancel(context, ref)),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: tokens.statusClosedFg,
                        side: BorderSide(
                          color: tokens.statusClosedFg.withValues(alpha: 0.45),
                        ),
                      ),
                      icon: const Icon(Icons.cancel_outlined, size: 18),
                      label: Text(i18n.t('cancel_order_cta')),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
      ),
    );
  }
}

class _OrderStageProgress extends StatelessWidget {
  const _OrderStageProgress({
    required this.currentIndex,
    required this.labels,
  });

  final int currentIndex;
  final List<String> labels;

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);
    const icons = <IconData>[
      Icons.receipt_rounded,
      Icons.soup_kitchen_rounded,
      Icons.check_circle_rounded,
      Icons.done_all_rounded,
    ];
    final activeAccent =
        currentIndex >= 2 ? tokens.statusDeliveredFg : tokens.brandPrimary;

    return Stack(
      alignment: Alignment.topCenter,
      children: <Widget>[
        Positioned(
          top: 16.5,
          left: 0,
          right: 0,
          child: Row(
            children: <Widget>[
              const Spacer(flex: 1),
              for (int i = 0; i < 3; i++)
                Expanded(
                  flex: 2,
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 280),
                    curve: Curves.easeOutCubic,
                    height: 3,
                    decoration: BoxDecoration(
                      color: i < currentIndex
                          ? activeAccent
                          : tokens.borderSubtle,
                      borderRadius: BorderRadius.circular(999),
                    ),
                  ),
                ),
              const Spacer(flex: 1),
            ],
          ),
        ),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            for (int i = 0; i < 4; i++)
              Expanded(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: <Widget>[
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 260),
                      curve: Curves.easeOutCubic,
                      width: 36,
                      height: 36,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: i <= currentIndex
                            ? activeAccent
                            : tokens.surfaceSubtle,
                        border: Border.all(
                          color: i <= currentIndex
                              ? Colors.transparent
                              : tokens.borderSubtle,
                        ),
                      ),
                      child: Icon(
                        icons[i],
                        size: 18,
                        color: i <= currentIndex
                            ? Colors.white
                            : tokens.textSecondary,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 2),
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.center,
                        child: Text(
                          labels[i],
                          maxLines: 1,
                          softWrap: false,
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.labelSmall?.copyWith(
                            color: i <= currentIndex
                                ? tokens.textPrimary
                                : tokens.textSecondary,
                            fontWeight: i <= currentIndex
                                ? FontWeight.w700
                                : FontWeight.w500,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ],
    );
  }
}

class _PastOrderHistoryCard extends ConsumerWidget {
  const _PastOrderHistoryCard({required this.order});

  static final DateFormat _dateFmt = DateFormat('dd MMM yyyy • HH:mm');

  final OrderModel order;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final i18n = ref.watch(i18nProvider);
    final tokens = EvaTokens.of(context);
    final timestamp = order.createdDateTime ?? DateTime.now();
    final formattedDate = _dateFmt.format(timestamp.toLocal());

    return RepaintBoundary(
      child: EvaSurfaceCard(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: AlignmentDirectional.centerStart,
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.baseline,
                          textBaseline: TextBaseline.alphabetic,
                          children: <Widget>[
                            Text(
                              order.pickupCode,
                              maxLines: 1,
                              softWrap: false,
                              style: Theme.of(context).textTheme.titleLarge
                                  ?.copyWith(
                                    fontFeatures: EvaThemeBuilder.tabularNums,
                                  ),
                            ),
                            const SizedBox(width: 8),
                            Text(
                              order.orderNumber,
                              maxLines: 1,
                              softWrap: false,
                              style: Theme.of(context).textTheme.labelMedium
                                  ?.copyWith(
                                    color: tokens.textSecondary,
                                    fontFeatures: EvaThemeBuilder.tabularNums,
                                  ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        formattedDate,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                EvaStatusBadge.forOrderStatus(
                  context: context,
                  status: order.status,
                  label: i18n.t('status_${order.status.name}'),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Text(
              order.regularItems
                  .map((OrderItemModel i) => '${i.quantity}× ${i18n.t(i.nameKey)}')
                  .join(' • '),
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            if (order.status == OrderStatus.cancelled &&
                order.cancelReason != null &&
                order.cancelReason!.trim().isNotEmpty) ...<Widget>[
              const SizedBox(height: 8),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                decoration: BoxDecoration(
                  color: tokens.statusClosedBg,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(
                  order.cancelReason!.trim(),
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: tokens.statusClosedFg,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
            const SizedBox(height: 12),
            Row(
              children: <Widget>[
                Expanded(
                  child: Text(
                    i18n.formatPrice(order.totalAmount),
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontFeatures: EvaThemeBuilder.tabularNums,
                    ),
                  ),
                ),
                OutlinedButton.icon(
                  onPressed: () {
                    unawaited(HapticFeedback.lightImpact());
                    final productsById = ref
                        .read(catalogProvider)
                        .productsById;
                    final added = ref
                        .read(cartProvider.notifier)
                        .reorderAvailableItems(order, productsById);
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(
                        content: Text(
                          added > 0
                              ? i18n.t('reordered_toast')
                              : i18n.t('out_of_stock'),
                        ),
                      ),
                    );
                    if (added > 0) {
                      context.go('/menu');
                    }
                  },
                  icon: const Icon(Icons.replay_rounded, size: 17),
                  label: Text(i18n.t('reorder_button')),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _CancelOrderDialog extends StatefulWidget {
  const _CancelOrderDialog({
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
  State<_CancelOrderDialog> createState() => _CancelOrderDialogState();
}

class _CancelOrderDialogState extends State<_CancelOrderDialog> {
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
