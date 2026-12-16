import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/state/app_preferences_provider.dart';
import '../../core/state/i18n_provider.dart';
import '../../design_system/eva_theme.dart';
import '../../design_system/widgets/eva_widgets.dart';
import '../catalog/state/catalog_provider.dart';
import 'state/student_wallet_provider.dart';

class StudentWalletHistorySheet extends ConsumerStatefulWidget {
  const StudentWalletHistorySheet({super.key});

  static Future<void> show(BuildContext context) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Colors.transparent,
      builder: (_) => const StudentWalletHistorySheet(),
    );
  }

  @override
  ConsumerState<StudentWalletHistorySheet> createState() =>
      _StudentWalletHistorySheetState();
}

class _StudentWalletHistorySheetState
    extends ConsumerState<StudentWalletHistorySheet> {
  @override
  void initState() {
    super.initState();
    unawaited(
      Future<void>.microtask(
        () => ref.read(studentWalletProvider.notifier).loadInitial(),
      ),
    );
  }

  String _actorLabel(String actorType, String Function(String) t) {
    return switch (actorType.toLowerCase()) {
      'order' => t('wallet_actor_order'),
      'refund' => t('wallet_actor_refund'),
      'admin' => t('wallet_actor_admin'),
      _ => actorType,
    };
  }

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);
    final i18n = ref.watch(i18nProvider);
    final lang = ref.watch(
      appPreferencesProvider.select(
        (AppPreferencesState s) => s.locale.languageCode,
      ),
    );
    final settings = ref.watch(
      catalogProvider.select((CatalogState s) => s.settings),
    );
    final wallet = ref.watch(studentWalletProvider);

    final currency = lang == 'ar'
        ? settings.currencySymbolAr
        : settings.currencySymbol;
    final dateFmt = DateFormat.yMMMd(lang).add_jm();

    return DraggableScrollableSheet(
      initialChildSize: 0.72,
      minChildSize: 0.45,
      maxChildSize: 0.94,
      expand: false,
      builder: (BuildContext context, ScrollController scrollController) {
        return Container(
          decoration: BoxDecoration(
            color: tokens.surfaceElevated,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
            border: Border(top: BorderSide(color: tokens.borderSubtle)),
          ),
          child: Column(
            children: <Widget>[
              const SizedBox(height: 10),
              Container(
                width: 42,
                height: 4,
                decoration: BoxDecoration(
                  color: tokens.borderSubtle,
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 14, 12, 12),
                child: Row(
                  children: <Widget>[
                    Container(
                      width: 38,
                      height: 38,
                      decoration: BoxDecoration(
                        color: tokens.brandSoftBg,
                        borderRadius: BorderRadius.circular(11),
                      ),
                      child: Icon(
                        Icons.account_balance_wallet_rounded,
                        color: tokens.brandPrimary,
                        size: 20,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text(
                            i18n.t('wallet_history_title'),
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                          Text(
                            '${i18n.t('wallet_balance_label')}: ${wallet.balance.toStringAsFixed(2)} $currency',
                            style: Theme.of(context).textTheme.labelMedium
                                ?.copyWith(
                                  color: tokens.brandPrimary,
                                  fontWeight: FontWeight.w700,
                                ),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: wallet.isLoading
                          ? null
                          : () => unawaited(
                              ref
                                  .read(studentWalletProvider.notifier)
                                  .loadInitial(),
                            ),
                      icon: const Icon(Icons.refresh_rounded),
                    ),
                    IconButton(
                      onPressed: () => Navigator.of(context).pop(),
                      icon: const Icon(Icons.close_rounded),
                    ),
                  ],
                ),
              ),
              Divider(height: 1, color: tokens.borderSubtle),
              if (wallet.error != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                  child: Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: tokens.statusClosedBg,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Row(
                      children: <Widget>[
                        Icon(
                          Icons.error_outline_rounded,
                          size: 18,
                          color: tokens.statusClosedFg,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            wallet.error!,
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(color: tokens.statusClosedFg),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              Expanded(
                child: wallet.isLoading && wallet.transactions.isEmpty
                    ? const Center(child: CircularProgressIndicator())
                    : wallet.transactions.isEmpty
                    ? Center(
                        child: Padding(
                          padding: const EdgeInsets.all(24),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: <Widget>[
                              Icon(
                                Icons.receipt_long_outlined,
                                size: 40,
                                color: tokens.textSecondary,
                              ),
                              const SizedBox(height: 10),
                              Text(
                                i18n.t('wallet_history_empty'),
                                textAlign: TextAlign.center,
                                style: Theme.of(context).textTheme.bodyMedium
                                    ?.copyWith(color: tokens.textSecondary),
                              ),
                            ],
                          ),
                        ),
                      )
                    : ListView.separated(
                        controller: scrollController,
                        padding: const EdgeInsets.fromLTRB(16, 14, 16, 24),
                        itemCount:
                            wallet.transactions.length +
                            (wallet.hasMore ? 1 : 0),
                        separatorBuilder: (_, _) => const SizedBox(height: 10),
                        itemBuilder: (BuildContext context, int index) {
                          if (index >= wallet.transactions.length) {
                            return Padding(
                              padding: const EdgeInsets.only(top: 6),
                              child: Center(
                                child: wallet.isLoadingMore
                                    ? const CircularProgressIndicator()
                                    : OutlinedButton(
                                        onPressed: () => unawaited(
                                          ref
                                              .read(
                                                studentWalletProvider.notifier,
                                              )
                                              .loadMore(),
                                        ),
                                        child: Text(i18n.t('load_more_cta')),
                                      ),
                              ),
                            );
                          }

                          final tx = wallet.transactions[index];
                          final isCredit = tx.deltaMinor >= 0;
                          final dt = tx.createdDateTime?.toLocal();
                          final formattedDate = dt != null
                              ? dateFmt.format(dt)
                              : tx.createdAt;
                          final sign = isCredit ? '+' : '';

                          return EvaSurfaceCard(
                            padding: const EdgeInsets.all(14),
                            child: Row(
                              children: <Widget>[
                                Container(
                                  width: 38,
                                  height: 38,
                                  decoration: BoxDecoration(
                                    color: isCredit
                                        ? tokens.statusDeliveredBg
                                        : tokens.statusClosedBg,
                                    borderRadius: BorderRadius.circular(11),
                                  ),
                                  child: Icon(
                                    isCredit
                                        ? Icons.south_west_rounded
                                        : Icons.north_east_rounded,
                                    size: 18,
                                    color: isCredit
                                        ? tokens.statusDeliveredFg
                                        : tokens.statusClosedFg,
                                  ),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: <Widget>[
                                      Text(
                                        tx.reason.isNotEmpty
                                            ? tx.reason
                                            : _actorLabel(tx.actorType, i18n.t),
                                        maxLines: 2,
                                        overflow: TextOverflow.ellipsis,
                                        style: Theme.of(context)
                                            .textTheme
                                            .bodyMedium
                                            ?.copyWith(
                                              fontWeight: FontWeight.w600,
                                            ),
                                      ),
                                      const SizedBox(height: 3),
                                      Row(
                                        children: <Widget>[
                                          Container(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 7,
                                              vertical: 2,
                                            ),
                                            decoration: BoxDecoration(
                                              color: tokens.surfaceSubtle,
                                              borderRadius:
                                                  BorderRadius.circular(6),
                                            ),
                                            child: Text(
                                              _actorLabel(tx.actorType, i18n.t),
                                              style: Theme.of(context)
                                                  .textTheme
                                                  .labelSmall
                                                  ?.copyWith(
                                                    color: tokens.textSecondary,
                                                  ),
                                            ),
                                          ),
                                          const SizedBox(width: 8),
                                          Expanded(
                                            child: Text(
                                              formattedDate,
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: Theme.of(context)
                                                  .textTheme
                                                  .labelSmall
                                                  ?.copyWith(
                                                    color: tokens.textSecondary,
                                                  ),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Column(
                                  crossAxisAlignment: CrossAxisAlignment.end,
                                  children: <Widget>[
                                    Text(
                                      '$sign${tx.delta.toStringAsFixed(2)} $currency',
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleSmall
                                          ?.copyWith(
                                            color: isCredit
                                                ? tokens.statusDeliveredFg
                                                : tokens.statusClosedFg,
                                            fontWeight: FontWeight.w700,
                                          ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      '${tx.balanceAfter.toStringAsFixed(2)} $currency',
                                      style: Theme.of(context)
                                          .textTheme
                                          .labelSmall
                                          ?.copyWith(
                                            color: tokens.textSecondary,
                                          ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          );
                        },
                      ),
              ),
            ],
          ),
        );
      },
    );
  }
}
