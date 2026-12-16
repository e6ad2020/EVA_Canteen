import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart' hide TextDirection;
import 'package:material_ui/material_ui.dart';

import '../../core/localization/eva_i18n.dart';
import '../../core/models/domain_models.dart';
import '../../core/network/api_error.dart';
import '../../core/state/i18n_provider.dart';
import '../../core/state/ui_notice_provider.dart';
import '../../design_system/eva_theme.dart';
import '../../design_system/widgets/eva_widgets.dart';
import '../catalog/state/catalog_provider.dart';
import 'state/admin_wallets_provider.dart';

class AdminOpsWalletView extends ConsumerStatefulWidget {
  const AdminOpsWalletView({super.key});

  @override
  ConsumerState<AdminOpsWalletView> createState() => _AdminOpsWalletViewState();
}

class _AdminOpsWalletViewState extends ConsumerState<AdminOpsWalletView> {
  static const int _walletPageSize = 5;

  String _walletQuery = '';
  int _walletPage = 0;
  Timer? _walletSearchDebounce;
  final _walletSearchCtrl = TextEditingController();
  late final TextEditingController _currEnCtrl;
  late final TextEditingController _currArCtrl;

  @override
  void initState() {
    super.initState();
    final settings = ref.read(catalogProvider).settings;
    _currEnCtrl = TextEditingController(
      text: settings.currencySymbol.isNotEmpty ? settings.currencySymbol : 'EGP',
    );
    _currArCtrl = TextEditingController(
      text: settings.currencySymbolAr.isNotEmpty
          ? settings.currencySymbolAr
          : 'ج.م',
    );

    Future.microtask(() {
      if (mounted) {
        _fetchWalletsPage(0);
      }
    });
  }

  void _fetchWalletsPage(int page, {String? queryOverride}) {
    final safePage = page < 0 ? 0 : page;
    final query = (queryOverride ?? _walletQuery).trim();
    setState(() => _walletPage = safePage);
    unawaited(
      ref.read(adminWalletsProvider.notifier).loadPage(
        query: query,
        limit: _walletPageSize,
        offset: safePage * _walletPageSize,
      ),
    );
  }

  @override
  void dispose() {
    _walletSearchDebounce?.cancel();
    _walletSearchCtrl.dispose();
    _currEnCtrl.dispose();
    _currArCtrl.dispose();
    super.dispose();
  }

  Future<void> _applySettingsUpdate({
    bool? canteenOpen,
    PaymentMethodsConfig? paymentMethods,
    String? currencySymbol,
    String? currencySymbolAr,
    String? successMessage,
  }) async {
    final i18n = ref.read(i18nProvider);
    try {
      await ref.read(catalogProvider.notifier).updateSettings(
        canteenOpen: canteenOpen,
        paymentMethods: paymentMethods,
        currencySymbol: currencySymbol,
        currencySymbolAr: currencySymbolAr,
      );
      if (successMessage != null && mounted) {
        ref.read(uiNoticeProvider.notifier).show(successMessage);
      }
    } catch (error) {
      if (!mounted) return;
      ref.read(uiNoticeProvider.notifier).show(
        localizeApiError(error, i18n),
        isError: true,
      );
    }
  }

  void _togglePaymentMethod(
    PaymentMethodsConfig current, {
    bool? cash,
    bool? card,
    bool? wallet,
  }) {
    final next = current.copyWith(cash: cash, card: card, wallet: wallet);
    if (next.enabledKeys.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('At least one payment method must remain enabled.'),
        ),
      );
      return;
    }
    HapticFeedback.selectionClick();
    unawaited(_applySettingsUpdate(paymentMethods: next));
  }

  Future<void> _openWalletAdjustDialog(
    BuildContext context, {
    required AdminWalletUserSummary user,
    required WalletAdjustMode initialMode,
  }) async {
    final i18n = ref.read(i18nProvider);
    final tokens = EvaTokens.of(context);
    WalletAdjustMode mode = initialMode;
    final amountCtrl = TextEditingController(text: '50');
    final reasonCtrl = TextEditingController(
      text: initialMode == WalletAdjustMode.credit
          ? 'Cash top-up at counter'
          : 'Manual balance adjustment',
    );
    bool isSubmitting = false;
    String? dialogError;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: Text(
            user.email,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          content: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${i18n.t('wallet_balance_label')}: ${i18n.formatPrice(user.balance)}',
                    style: Theme.of(ctx).textTheme.titleMedium,
                  ),
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    child: SegmentedButton<WalletAdjustMode>(
                      showSelectedIcon: false,
                      segments: [
                        ButtonSegment(
                          value: WalletAdjustMode.credit,
                          label: Text(i18n.t('wallet_add')),
                        ),
                        ButtonSegment(
                          value: WalletAdjustMode.deduct,
                          label: Text(i18n.t('wallet_deduct')),
                        ),
                        ButtonSegment(
                          value: WalletAdjustMode.set,
                          label: Text(i18n.t('wallet_set')),
                        ),
                      ],
                      selected: {mode},
                      onSelectionChanged: isSubmitting
                          ? null
                          : (s) => setDialogState(() {
                              mode = s.first;
                              dialogError = null;
                            }),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    children: [
                      for (final preset in const [20, 50, 100, 200])
                        ActionChip(
                          label: Text('$preset ${i18n.currencySymbol}'),
                          onPressed: isSubmitting
                              ? null
                              : () => amountCtrl.text = '$preset',
                        ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: amountCtrl,
                    enabled: !isSubmitting,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration: InputDecoration(
                      labelText: 'Amount (${i18n.currencySymbol})',
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: reasonCtrl,
                    enabled: !isSubmitting,
                    decoration: InputDecoration(
                      labelText: i18n.isRtl
                          ? 'ملاحظة / السبب'
                          : 'Reason / Note',
                    ),
                  ),
                  if (dialogError != null) ...[
                    const SizedBox(height: 10),
                    Text(
                      dialogError!,
                      style: Theme.of(ctx).textTheme.bodySmall?.copyWith(
                        color: tokens.statusClosedFg,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: isSubmitting ? null : () => Navigator.of(ctx).pop(),
              child: Text(i18n.t('cancel_cta')),
            ),
            FilledButton(
              onPressed: isSubmitting
                  ? null
                  : () async {
                      final val = double.tryParse(amountCtrl.text.trim());
                      if (val == null ||
                          val < 0 ||
                          (mode != WalletAdjustMode.set && val <= 0)) {
                        setDialogState(() {
                          dialogError = i18n.isRtl
                              ? 'يرجى إدخال مبلغ صالح.'
                              : 'Please enter a valid amount.';
                        });
                        return;
                      }
                      setDialogState(() {
                        isSubmitting = true;
                        dialogError = null;
                      });
                      unawaited(HapticFeedback.mediumImpact());
                      try {
                        await ref.read(adminWalletsProvider.notifier).adjustWallet(
                          userId: user.id,
                          mode: mode,
                          amountMinor: toMinorUnits(val),
                          reason: reasonCtrl.text.trim(),
                        );
                        if (ctx.mounted) {
                          Navigator.of(ctx).pop();
                        }
                        if (mounted) {
                          ref.read(uiNoticeProvider.notifier).show(
                            i18n.t('save_cta'),
                          );
                        }
                      } catch (error) {
                        if (ctx.mounted) {
                          setDialogState(() {
                            isSubmitting = false;
                            dialogError = localizeApiError(error, i18n);
                          });
                        }
                      }
                    },
              child: isSubmitting
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : Text(i18n.t('save_cta')),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _showExportDialog(BuildContext context) async {
    final i18n = ref.read(i18nProvider);
    late final String jsonText;
    try {
      final payload = await ref.read(catalogProvider.notifier).exportConfig();
      jsonText = const JsonEncoder.withIndent('  ').convert(payload);
    } catch (error) {
      if (mounted) {
        ref.read(uiNoticeProvider.notifier).show(
          localizeApiError(error, i18n),
          isError: true,
        );
      }
      return;
    }

    if (!context.mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(i18n.t('catalog_backup_title')),
        content: SizedBox(
          width: 560,
          height: 320,
          child: TextField(
            controller: TextEditingController(text: jsonText),
            readOnly: true,
            maxLines: null,
            expands: true,
            style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: Text(i18n.t('cancel_cta')),
          ),
          FilledButton.icon(
            onPressed: () {
              unawaited(Clipboard.setData(ClipboardData(text: jsonText)));
              Navigator.of(ctx).pop();
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('Catalog JSON copied!')),
              );
            },
            icon: const Icon(Icons.copy_rounded, size: 17),
            label: const Text('Copy JSON'),
          ),
        ],
      ),
    );
  }

  Future<void> _showImportDialog(BuildContext context) async {
    final i18n = ref.read(i18nProvider);
    final tokens = EvaTokens.of(context);
    final pasteCtrl = TextEditingController();
    String? err;
    ConfigImportResult? dryRunPreview;
    bool isRunning = false;

    Map<String, Object?>? parsePayload() {
      try {
        final decoded = jsonDecode(pasteCtrl.text.trim());
        if (decoded is! Map<Object?, Object?>) {
          return null;
        }
        return <String, Object?>{
          for (final entry in decoded.entries)
            if (entry.key != null) entry.key.toString(): entry.value,
        };
      } catch (_) {
        return null;
      }
    }

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) {
          Future<void> runImport({required bool dryRun}) async {
            if (isRunning) return;
            final payload = parsePayload();
            if (payload == null) {
              setDialogState(() {
                dryRunPreview = null;
                err = i18n.isRtl
                    ? 'ملف JSON غير صالح.'
                    : 'Invalid JSON payload.';
              });
              return;
            }
            setDialogState(() {
              isRunning = true;
              err = null;
            });
            try {
              final result = await ref
                  .read(catalogProvider.notifier)
                  .importConfig(payload: payload, dryRun: dryRun);
              if (!ctx.mounted) return;
              if (dryRun) {
                setDialogState(() {
                  isRunning = false;
                  dryRunPreview = result;
                });
              } else {
                Navigator.of(ctx).pop();
                if (mounted) {
                  ref.read(uiNoticeProvider.notifier).show(
                    'Catalog imported (v${result.catalogVersion}: '
                    '${result.categoriesCount} categories, '
                    '${result.productsCount} products, '
                    '${result.bundlesCount} bundles).',
                  );
                }
              }
            } catch (error) {
              if (!ctx.mounted) return;
              setDialogState(() {
                isRunning = false;
                dryRunPreview = null;
                err = localizeApiError(error, i18n);
              });
            }
          }

          return AlertDialog(
            title: Text(i18n.t('catalog_backup_title')),
            content: SizedBox(
              width: 560,
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      i18n.isRtl
                          ? 'الصق ملف JSON المصدّر سابقاً للمعاينة أو الاستيراد:'
                          : 'Paste a previously exported catalog JSON payload to validate (dry-run) or apply:',
                      style: Theme.of(ctx).textTheme.bodySmall,
                    ),
                    const SizedBox(height: 10),
                    SizedBox(
                      height: 220,
                      child: TextField(
                        controller: pasteCtrl,
                        enabled: !isRunning,
                        maxLines: null,
                        expands: true,
                        textDirection: TextDirection.ltr,
                        style: const TextStyle(
                          fontFamily: 'monospace',
                          fontSize: 12,
                        ),
                        decoration: const InputDecoration(
                          hintText:
                              '{ "categories": [...], "products": [...], "bundles": [...] }',
                        ),
                      ),
                    ),
                    if (dryRunPreview != null) ...[
                      const SizedBox(height: 10),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: tokens.statusDeliveredBg,
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Text(
                          i18n.isRtl
                              ? 'معاينة ناجحة: ${dryRunPreview!.categoriesCount} فئات، '
                                  '${dryRunPreview!.productsCount} منتجات، '
                                  '${dryRunPreview!.bundlesCount} عروض.'
                              : 'Dry-run valid: ${dryRunPreview!.categoriesCount} categories, '
                                  '${dryRunPreview!.productsCount} products, '
                                  '${dryRunPreview!.bundlesCount} bundles, '
                                  '${dryRunPreview!.translationsCount} translations.',
                          style: Theme.of(ctx).textTheme.bodySmall?.copyWith(
                            color: tokens.statusDeliveredFg,
                          ),
                        ),
                      ),
                    ],
                    if (err != null) ...[
                      const SizedBox(height: 8),
                      Text(err!, style: TextStyle(color: tokens.statusClosedFg)),
                    ],
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                onPressed: isRunning ? null : () => Navigator.of(ctx).pop(),
                child: Text(i18n.t('cancel_cta')),
              ),
              OutlinedButton.icon(
                onPressed: isRunning ? null : () => runImport(dryRun: true),
                icon: const Icon(Icons.fact_check_outlined, size: 17),
                label: Text(i18n.isRtl ? 'فحص تجريبي' : 'Dry Run'),
              ),
              FilledButton.icon(
                onPressed: isRunning ? null : () => runImport(dryRun: false),
                icon: const Icon(Icons.upload_file_rounded, size: 17),
                label: Text(i18n.isRtl ? 'تطبيق الاستيراد' : 'Import & Apply'),
              ),
            ],
          );
        },
      ),
    );
  }

  void _saveCurrency(EvaTranslator i18n) {
    HapticFeedback.selectionClick();
    unawaited(
      _applySettingsUpdate(
        currencySymbol: _currEnCtrl.text.trim(),
        currencySymbolAr: _currArCtrl.text.trim(),
        successMessage: i18n.t('save_cta'),
      ),
    );
  }

  static final _txDateFmt = DateFormat('MM/dd HH:mm');

  @override
  Widget build(BuildContext context) {
    final tokens = EvaTokens.of(context);
    final i18n = ref.watch(i18nProvider);
    final (isCanteenOpen, paymentMethods) = ref.watch(
      catalogProvider.select(
        (s) => (s.settings.canteenOpen, s.settings.paymentMethods),
      ),
    );
    final walletsState = ref.watch(adminWalletsProvider);
    final wallets = walletsState.page;
    final totalMatched = wallets.totalUsers;
    final totalAccounts = wallets.totalAccounts > 0
        ? wallets.totalAccounts
        : totalMatched;
    final totalPages = totalMatched == 0
        ? 1
        : ((totalMatched + _walletPageSize - 1) ~/ _walletPageSize);
    final currentPage = (wallets.offset ~/ _walletPageSize).clamp(
      0,
      totalPages - 1,
    );
    final visibleUsers = wallets.users
        .take(_walletPageSize)
        .toList(growable: false);
    final rangeStart = totalMatched == 0 ? 0 : wallets.offset + 1;
    final rangeEnd = totalMatched == 0
        ? 0
        : wallets.offset + visibleUsers.length;

    return EvaFloatingHeaderScaffold(
      initialHeaderHeight: 68.0,
      headerBuilder: (context, isScrolled) => EvaGlassBar(
        isScrolled: isScrolled,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Row(
          children: [
            Expanded(
              child: Text(
                i18n.t('admin_ops_title'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.headlineSmall,
              ),
            ),
            IconButton.filledTonal(
              tooltip: 'Refresh',
              onPressed: () => _fetchWalletsPage(_walletPage),
              icon: const Icon(Icons.refresh_rounded, size: 20),
            ),
          ],
        ),
      ),
      bodyBuilder: (context, topClearance, _) => ListView(
        padding: EdgeInsets.fromLTRB(
          16,
          topClearance + 8,
          16,
          28 + EvaFloatingNavBar.bottomClearance(context),
        ),
        children: [
              Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 960),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      // 1. Service Open/Closed & Payment Methods
                      EvaReveal(
                        index: 0,
                        child: LayoutBuilder(
                          builder: (context, constraints) {
                            final wide = constraints.maxWidth >= 740;
                            final statusCard = _buildStorefrontCard(
                              context,
                              isCanteenOpen,
                              i18n,
                              tokens,
                            );
                            final payCard = _buildPaymentMethodsCard(
                              context,
                              paymentMethods,
                              i18n,
                              tokens,
                            );
                            if (wide) {
                              return Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Expanded(child: statusCard),
                                  const SizedBox(width: 16),
                                  Expanded(child: payCard),
                                ],
                              );
                            }
                            return Column(
                              children: [
                                statusCard,
                                const SizedBox(height: 14),
                                payCard,
                              ],
                            );
                          },
                        ),
                      ),

                      const SizedBox(height: 16),

                      // 2. Customer Wallet Balances Desk
                      EvaReveal(
                        index: 1,
                        child: EvaSurfaceCard(
                          padding: const EdgeInsets.all(18),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Icon(
                                    Icons.account_balance_wallet_rounded,
                                    color: tokens.brandPrimary,
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Text(
                                      i18n.t('wallet_desk_title'),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: Theme.of(
                                        context,
                                      ).textTheme.titleLarge,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  EvaStatusBadge(
                                    label: i18n.t('wallet_accounts_count', {
                                      'count': '$totalAccounts',
                                    }),
                                    background: tokens.brandSoftBg,
                                    foreground: tokens.brandPrimary,
                                  ),
                                ],
                              ),
                              const SizedBox(height: 12),
                              TextField(
                                controller: _walletSearchCtrl,
                                onChanged: (v) {
                                  setState(() {
                                    _walletQuery = v;
                                    _walletPage = 0;
                                  });
                                  _walletSearchDebounce?.cancel();
                                  _walletSearchDebounce = Timer(
                                    const Duration(milliseconds: 250),
                                    () {
                                      if (mounted) {
                                        _fetchWalletsPage(
                                          0,
                                          queryOverride: v,
                                        );
                                      }
                                    },
                                  );
                                },
                                onSubmitted: (v) {
                                  _walletSearchDebounce?.cancel();
                                  _fetchWalletsPage(0, queryOverride: v);
                                },
                                decoration: InputDecoration(
                                  hintText: i18n.t('wallet_search_hint'),
                                  prefixIcon: const Icon(
                                    Icons.search_rounded,
                                    size: 20,
                                  ),
                                  suffixIcon: _walletQuery.isEmpty
                                      ? null
                                      : IconButton(
                                          onPressed: () {
                                            _walletSearchDebounce?.cancel();
                                            _walletSearchCtrl.clear();
                                            setState(() => _walletQuery = '');
                                            _fetchWalletsPage(
                                              0,
                                              queryOverride: '',
                                            );
                                          },
                                          icon: const Icon(
                                            Icons.close_rounded,
                                            size: 18,
                                          ),
                                        ),
                                ),
                              ),
                              const SizedBox(height: 14),
                              if (visibleUsers.isEmpty)
                                Padding(
                                  padding: const EdgeInsets.symmetric(
                                    vertical: 16,
                                  ),
                                  child: Text(
                                    i18n.t('wallet_empty_hint'),
                                    style: Theme.of(
                                      context,
                                    ).textTheme.bodySmall,
                                  ),
                                )
                              else
                                for (final u in visibleUsers)
                                  Padding(
                                    padding: const EdgeInsets.only(bottom: 10),
                                    child: _CustomerWalletRow(
                                      user: u,
                                      i18n: i18n,
                                      tokens: tokens,
                                      onAdjust: (mode) => unawaited(
                                        _openWalletAdjustDialog(
                                          context,
                                          user: u,
                                          initialMode: mode,
                                        ),
                                      ),
                                    ),
                                  ),

                              if (totalMatched > _walletPageSize ||
                                  currentPage > 0) ...[
                                const SizedBox(height: 4),
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        i18n.isRtl
                                            ? 'عرض $rangeStart–$rangeEnd من $totalMatched'
                                            : 'Showing $rangeStart–$rangeEnd of $totalMatched',
                                        style: Theme.of(
                                          context,
                                        ).textTheme.bodySmall,
                                      ),
                                    ),
                                    IconButton.outlined(
                                      tooltip: i18n.isRtl ? 'السابق' : 'Previous',
                                      visualDensity: VisualDensity.compact,
                                      onPressed: currentPage > 0
                                          ? () => _fetchWalletsPage(
                                              currentPage - 1,
                                            )
                                          : null,
                                      icon: Icon(
                                        i18n.isRtl
                                            ? Icons.chevron_right_rounded
                                            : Icons.chevron_left_rounded,
                                        size: 20,
                                      ),
                                    ),
                                    Padding(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 10,
                                      ),
                                      child: Text(
                                        '${currentPage + 1} / $totalPages',
                                        style: Theme.of(context)
                                            .textTheme
                                            .labelMedium
                                            ?.copyWith(
                                              fontFeatures:
                                                  EvaThemeBuilder.tabularNums,
                                            ),
                                      ),
                                    ),
                                    IconButton.outlined(
                                      tooltip: i18n.isRtl ? 'التالي' : 'Next',
                                      visualDensity: VisualDensity.compact,
                                      onPressed:
                                          wallets.hasMore ||
                                              currentPage + 1 < totalPages
                                          ? () => _fetchWalletsPage(
                                              currentPage + 1,
                                            )
                                          : null,
                                      icon: Icon(
                                        i18n.isRtl
                                            ? Icons.chevron_left_rounded
                                            : Icons.chevron_right_rounded,
                                        size: 20,
                                      ),
                                    ),
                                  ],
                                ),
                              ],

                              if (wallets.recentTransactions.isNotEmpty) ...[
                                const SizedBox(height: 14),
                                Divider(color: tokens.borderSubtle),
                                const SizedBox(height: 10),
                                Text(
                                  i18n.isRtl
                                      ? 'آخر حركات المحفظة'
                                      : 'Recent Wallet Activity',
                                  style: Theme.of(context).textTheme.titleSmall,
                                ),
                                const SizedBox(height: 8),
                                for (final tx
                                    in wallets.recentTransactions.take(5))
                                  Padding(
                                    padding: const EdgeInsets.only(bottom: 6),
                                    child: Row(
                                      children: [
                                        Icon(
                                          tx.delta >= 0
                                              ? Icons.south_west_rounded
                                              : Icons.north_east_rounded,
                                          size: 15,
                                          color: tx.delta >= 0
                                              ? tokens.statusDeliveredFg
                                              : tokens.statusClosedFg,
                                        ),
                                        const SizedBox(width: 8),
                                        Expanded(
                                          child: Text(
                                            '${tx.userEmail ?? ''} — ${tx.reason}',
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: Theme.of(
                                              context,
                                            ).textTheme.bodySmall,
                                          ),
                                        ),
                                        const SizedBox(width: 8),
                                        Text(
                                          _txDateFmt.format(
                                            (tx.createdDateTime ??
                                                    DateTime.now())
                                                .toLocal(),
                                          ),
                                          style: Theme.of(
                                            context,
                                          ).textTheme.labelSmall,
                                        ),
                                        const SizedBox(width: 10),
                                        Text(
                                          '${tx.delta >= 0 ? "+" : ""}${i18n.formatPrice(tx.delta)}',
                                          style: Theme.of(context)
                                              .textTheme
                                              .labelMedium
                                              ?.copyWith(
                                                color: tx.delta >= 0
                                                    ? tokens.statusDeliveredFg
                                                    : tokens.statusClosedFg,
                                                fontFeatures:
                                                    EvaThemeBuilder.tabularNums,
                                              ),
                                        ),
                                      ],
                                    ),
                                  ),
                              ],
                            ],
                          ),
                        ),
                      ),

                      const SizedBox(height: 16),

                      // 3. Bilingual Currency & Catalog Backup (Responsive!)
                      EvaReveal(
                        index: 2,
                        child: EvaSurfaceCard(
                          padding: const EdgeInsets.all(18),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                i18n.t('currency_settings_title'),
                                style: Theme.of(context).textTheme.titleLarge,
                              ),
                              const SizedBox(height: 12),
                              LayoutBuilder(
                                builder: (context, constraints) {
                                  final enField = TextField(
                                    controller: _currEnCtrl,
                                    textDirection: TextDirection.ltr,
                                    decoration: const InputDecoration(
                                      labelText: 'English (L.E)',
                                    ),
                                  );
                                  final arField = TextField(
                                    controller: _currArCtrl,
                                    textDirection: TextDirection.rtl,
                                    decoration: const InputDecoration(
                                      labelText: 'العربية (ج.م)',
                                    ),
                                  );
                                  final saveBtn = FilledButton(
                                    onPressed: () => _saveCurrency(i18n),
                                    child: Text(i18n.t('save_cta')),
                                  );

                                  if (constraints.maxWidth >= 540) {
                                    return Row(
                                      children: [
                                        Expanded(child: enField),
                                        const SizedBox(width: 12),
                                        Expanded(child: arField),
                                        const SizedBox(width: 12),
                                        saveBtn,
                                      ],
                                    );
                                  }

                                  if (constraints.maxWidth < 320) {
                                    return Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.stretch,
                                      children: [
                                        enField,
                                        const SizedBox(height: 10),
                                        arField,
                                        const SizedBox(height: 12),
                                        saveBtn,
                                      ],
                                    );
                                  }

                                  return Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.stretch,
                                    children: [
                                      Row(
                                        children: [
                                          Expanded(child: enField),
                                          const SizedBox(width: 12),
                                          Expanded(child: arField),
                                        ],
                                      ),
                                      const SizedBox(height: 12),
                                      saveBtn,
                                    ],
                                  );
                                },
                              ),
                              const SizedBox(height: 20),
                              Divider(color: tokens.borderSubtle),
                              const SizedBox(height: 14),
                              Text(
                                i18n.t('catalog_backup_title'),
                                style: Theme.of(context).textTheme.titleLarge,
                              ),
                              const SizedBox(height: 10),
                              Wrap(
                                spacing: 12,
                                runSpacing: 10,
                                children: [
                                  OutlinedButton.icon(
                                    onPressed: () =>
                                        unawaited(_showExportDialog(context)),
                                    icon: const Icon(
                                      Icons.download_rounded,
                                      size: 18,
                                    ),
                                    label: Text(
                                      i18n.isRtl
                                          ? 'تصدير ملف JSON'
                                          : 'Export JSON',
                                    ),
                                  ),
                                  OutlinedButton.icon(
                                    onPressed: () =>
                                        unawaited(_showImportDialog(context)),
                                    icon: const Icon(
                                      Icons.upload_file_rounded,
                                      size: 18,
                                    ),
                                    label: Text(
                                      i18n.isRtl
                                          ? 'استيراد ملف JSON'
                                          : 'Import JSON',
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
    );
  }

  Widget _buildStorefrontCard(
    BuildContext context,
    bool isCanteenOpen,
    EvaTranslator i18n,
    EvaTokens tokens,
  ) {
    return EvaSurfaceCard(
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  i18n.t('storefront_status_card'),
                  style: Theme.of(context).textTheme.titleLarge,
                ),
              ),
              Switch(
                value: isCanteenOpen,
                onChanged: (val) {
                  HapticFeedback.mediumImpact();
                  unawaited(_applySettingsUpdate(canteenOpen: val));
                },
              ),
            ],
          ),
          const SizedBox(height: 8),
          EvaStatusBadge(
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
          const SizedBox(height: 10),
          Text(
            i18n.isRtl
                ? 'عند الإغلاق، يظل بإمكان الزوار تصفح القائمة والأسعار مع إيقاف إرسال طلبات جديدة مؤقتاً.'
                : 'When closed, guests can still browse the menu and prices while checkout stays paused.',
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ],
      ),
    );
  }

  Widget _buildPaymentMethodsCard(
    BuildContext context,
    PaymentMethodsConfig methods,
    EvaTranslator i18n,
    EvaTokens tokens,
  ) {
    return EvaSurfaceCard(
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            i18n.t('payment_controls_title'),
            style: Theme.of(context).textTheme.titleLarge,
          ),
          const SizedBox(height: 8),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            dense: true,
            secondary: Icon(
              Icons.payments_outlined,
              color: tokens.brandPrimary,
            ),
            title: Text(i18n.t('payment_cash')),
            value: methods.cash,
            onChanged: (v) => _togglePaymentMethod(methods, cash: v),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            dense: true,
            secondary: Icon(
              Icons.credit_card_rounded,
              color: tokens.brandPrimary,
            ),
            title: Text(i18n.t('payment_card')),
            value: methods.card,
            onChanged: (v) => _togglePaymentMethod(methods, card: v),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            dense: true,
            secondary: Icon(
              Icons.account_balance_wallet_rounded,
              color: tokens.brandPrimary,
            ),
            title: Text(i18n.t('payment_wallet')),
            value: methods.wallet,
            onChanged: (v) => _togglePaymentMethod(methods, wallet: v),
          ),
        ],
      ),
    );
  }
}

class _CustomerWalletRow extends StatelessWidget {
  const _CustomerWalletRow({
    required this.user,
    required this.i18n,
    required this.tokens,
    required this.onAdjust,
  });

  final AdminWalletUserSummary user;
  final EvaTranslator i18n;
  final EvaTokens tokens;
  final void Function(WalletAdjustMode mode) onAdjust;

  @override
  Widget build(BuildContext context) {
    final balancePill = Container(
      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
      decoration: BoxDecoration(
        color: tokens.surfaceElevated,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: tokens.borderSubtle),
      ),
      child: Text(
        i18n.formatPrice(user.balance),
        style: Theme.of(context).textTheme.titleMedium?.copyWith(
          color: tokens.statusDeliveredFg,
          fontFeatures: EvaThemeBuilder.tabularNums,
        ),
      ),
    );

    final identityInfo = Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            user.email,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.titleMedium,
          ),
          const SizedBox(height: 2),
          Text(
            i18n.isRtl
                ? '${user.orderCount} طلبات • إجمالي ${i18n.formatPrice(user.totalSpent)}'
                : '${user.orderCount} orders • Spent ${i18n.formatPrice(user.totalSpent)}',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              fontFeatures: EvaThemeBuilder.tabularNums,
            ),
          ),
        ],
      ),
    );

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: tokens.surfaceSubtle,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: tokens.borderSubtle.withValues(alpha: 0.65)),
      ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final isWide = constraints.maxWidth >= 560;

          if (isWide) {
            return Row(
              children: [
                EvaAvatar(profilePic: user.profilePic, radius: 19),
                const SizedBox(width: 10),
                identityInfo,
                const SizedBox(width: 12),
                balancePill,
                const SizedBox(width: 8),
                FilledButton.tonal(
                  onPressed: () => onAdjust(WalletAdjustMode.credit),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size(0, 38),
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                  ),
                  child: Text(i18n.t('wallet_add')),
                ),
                const SizedBox(width: 8),
                OutlinedButton(
                  onPressed: () => onAdjust(WalletAdjustMode.deduct),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 38),
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                  ),
                  child: Text(i18n.t('wallet_deduct')),
                ),
                const SizedBox(width: 6),
                OutlinedButton(
                  onPressed: () => onAdjust(WalletAdjustMode.set),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 38),
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                  ),
                  child: Text(i18n.t('wallet_set')),
                ),
              ],
            );
          }

          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  EvaAvatar(profilePic: user.profilePic, radius: 18),
                  const SizedBox(width: 10),
                  identityInfo,
                  const SizedBox(width: 8),
                  balancePill,
                ],
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: FilledButton.tonal(
                      onPressed: () => onAdjust(WalletAdjustMode.credit),
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(0, 38),
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                      ),
                      child: Text(
                        i18n.t('wallet_add'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: OutlinedButton(
                      onPressed: () => onAdjust(WalletAdjustMode.deduct),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 38),
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                      ),
                      child: Text(
                        i18n.t('wallet_deduct'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  OutlinedButton(
                    onPressed: () => onAdjust(WalletAdjustMode.set),
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size(0, 38),
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                    ),
                    child: Text(
                      i18n.t('wallet_set'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
              ),
            ],
          );
        },
      ),
    );
  }
}
