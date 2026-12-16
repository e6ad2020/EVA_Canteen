import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { hashScryptPassword } from '../../shared/security/password.js';
import { createDbClient, type DbClient } from './client.js';
import { createDbPool } from './pool.js';
import {
  appSettings,
  bundleItems,
  bundles,
  categories,
  products,
  translations,
  users,
  walletTransactions,
} from './schema/index.js';

export interface SeedOptions {
  nodeEnv?: 'development' | 'test' | 'production';
  includeDemoData?: boolean;
  bootstrapAdminEmail?: string;
  bootstrapAdminPassword?: string;
}

export interface SeedSummary {
  usersInserted: number;
  categoriesInserted: number;
  productsInserted: number;
  bundlesInserted: number;
  bundleItemsInserted: number;
  settingsInserted: number;
  translationsInserted: number;
  walletTransactionsInserted: number;
}

const SEED_CATEGORIES = [
  { slug: 'lunch', nameKey: 'sort_lunch', displayOrder: 0, isArchive: false },
  { slug: 'sweet', nameKey: 'sort_sweet', displayOrder: 1, isArchive: false },
  { slug: 'snacks', nameKey: 'sort_snacks', displayOrder: 2, isArchive: false },
  { slug: 'archive', nameKey: 'sort_archive', displayOrder: 3, isArchive: true },
] as const;

const SEED_PRODUCTS = [
  {
    slug: 'pizza',
    categorySlug: 'lunch',
    nameKey: 'item_name_pizza',
    descriptionKey: 'item_desc_pizza',
    priceMinor: 7000,
    quantity: 0,
    isUnlimited: true,
    displayOrder: 0,
  },
  {
    slug: 'burger',
    categorySlug: 'lunch',
    nameKey: 'item_name_burger',
    descriptionKey: 'item_desc_burger',
    priceMinor: 6000,
    quantity: 0,
    isUnlimited: true,
    displayOrder: 1,
  },
  {
    slug: 'salad',
    categorySlug: 'lunch',
    nameKey: 'item_name_salad',
    descriptionKey: 'item_desc_salad',
    priceMinor: 4500,
    quantity: 0,
    isUnlimited: true,
    displayOrder: 2,
  },
  {
    slug: 'pasta',
    categorySlug: 'lunch',
    nameKey: 'item_name_pasta',
    descriptionKey: 'item_desc_pasta',
    priceMinor: 5500,
    quantity: 25,
    isUnlimited: false,
    displayOrder: 3,
  },
  {
    slug: 'sandwich',
    categorySlug: 'lunch',
    nameKey: 'item_name_sandwich',
    descriptionKey: 'item_desc_sandwich',
    priceMinor: 5000,
    quantity: 30,
    isUnlimited: false,
    displayOrder: 4,
  },
  {
    slug: 'soup',
    categorySlug: 'lunch',
    nameKey: 'item_name_soup',
    descriptionKey: 'item_desc_soup',
    priceMinor: 3500,
    quantity: 20,
    isUnlimited: false,
    displayOrder: 5,
  },
  {
    slug: 'cake',
    categorySlug: 'sweet',
    nameKey: 'item_name_cake',
    descriptionKey: 'item_desc_cake',
    priceMinor: 4000,
    quantity: 0,
    isUnlimited: true,
    displayOrder: 0,
  },
  {
    slug: 'coffee',
    categorySlug: 'sweet',
    nameKey: 'item_name_coffee',
    descriptionKey: 'item_desc_coffee',
    priceMinor: 3000,
    quantity: 0,
    isUnlimited: true,
    displayOrder: 1,
  },
  {
    slug: 'juice',
    categorySlug: 'sweet',
    nameKey: 'item_name_juice',
    descriptionKey: 'item_desc_juice',
    priceMinor: 2000,
    quantity: 0,
    isUnlimited: true,
    displayOrder: 2,
  },
  {
    slug: 'cookies',
    categorySlug: 'sweet',
    nameKey: 'item_name_cookies',
    descriptionKey: 'item_desc_cookies',
    priceMinor: 2000,
    quantity: 35,
    isUnlimited: false,
    displayOrder: 3,
  },
  {
    slug: 'croissant',
    categorySlug: 'sweet',
    nameKey: 'item_name_croissant',
    descriptionKey: 'item_desc_croissant',
    priceMinor: 2500,
    quantity: 4, // Deliberately low stock (<= 5) for analytics alert testing
    isUnlimited: false,
    displayOrder: 4,
  },
  {
    slug: 'muffin',
    categorySlug: 'sweet',
    nameKey: 'item_name_muffin',
    descriptionKey: 'item_desc_muffin',
    priceMinor: 2200,
    quantity: 18,
    isUnlimited: false,
    displayOrder: 5,
  },
  {
    slug: 'fries',
    categorySlug: 'snacks',
    nameKey: 'item_name_fries',
    descriptionKey: 'item_desc_fries',
    priceMinor: 3500,
    quantity: 0,
    isUnlimited: true,
    displayOrder: 0,
  },
  {
    slug: 'soda',
    categorySlug: 'snacks',
    nameKey: 'item_name_soda',
    descriptionKey: 'item_desc_soda',
    priceMinor: 1500,
    quantity: 0,
    isUnlimited: true,
    displayOrder: 1,
  },
  {
    slug: 'chips',
    categorySlug: 'snacks',
    nameKey: 'item_name_chips',
    descriptionKey: 'item_desc_chips',
    priceMinor: 1000,
    quantity: 40,
    isUnlimited: false,
    displayOrder: 2,
  },
  {
    slug: 'onionrings',
    categorySlug: 'snacks',
    nameKey: 'item_name_onionrings',
    descriptionKey: 'item_desc_onionrings',
    priceMinor: 3000,
    quantity: 15,
    isUnlimited: false,
    displayOrder: 3,
  },
] as const;

const SEED_BUNDLES = [
  {
    slug: 'bundle-lunch-deal',
    nameKey: 'bundle_lunch_deal_name',
    descriptionKey: 'bundle_lunch_deal_desc',
    discountPercent: 15,
    isSuggestion: false,
    displayOrder: 0,
    productSlugs: ['pizza', 'salad', 'soda'],
  },
  {
    slug: 'bundle-sweet-treat',
    nameKey: 'bundle_sweet_treat_name',
    descriptionKey: 'bundle_sweet_treat_desc',
    discountPercent: 20,
    isSuggestion: false,
    displayOrder: 1,
    productSlugs: ['cake', 'coffee', 'croissant'],
  },
  {
    slug: 'sugg-1',
    nameKey: 'suggestion_burger_combo_name',
    descriptionKey: 'suggestion_burger_combo_desc',
    discountPercent: 0,
    isSuggestion: true,
    displayOrder: 2,
    productSlugs: ['burger', 'fries', 'soda'],
  },
  {
    slug: 'sugg-2',
    nameKey: 'suggestion_coffee_break_name',
    descriptionKey: 'suggestion_coffee_break_desc',
    discountPercent: 0,
    isSuggestion: true,
    displayOrder: 3,
    productSlugs: ['coffee', 'muffin'],
  },
  {
    slug: 'sugg-3',
    nameKey: 'suggestion_lunch_light_name',
    descriptionKey: 'suggestion_lunch_light_desc',
    discountPercent: 0,
    isSuggestion: true,
    displayOrder: 4,
    productSlugs: ['salad', 'juice'],
  },
] as const;

const SEED_TRANSLATIONS: ReadonlyArray<{ key: string; en: string; ar: string }> = [
  { key: 'sort_lunch', en: 'Lunch', ar: 'غداء' },
  { key: 'sort_sweet', en: 'Sweet', ar: 'حلويات' },
  { key: 'sort_snacks', en: 'Snacks', ar: 'خفيف' },
  { key: 'sort_archive', en: 'Archive', ar: 'الأرشيف' },
  { key: 'currency_symbol', en: 'L.E', ar: 'ج.م' },
  { key: 'bundle_discount_applied', en: 'Bundle Discount', ar: 'خصم الحزمة' },

  { key: 'item_name_pizza', en: 'Pizza', ar: 'بيتزا' },
  {
    key: 'item_desc_pizza',
    en: 'Classic cheese pizza with a tangy tomato sauce and a crispy crust.',
    ar: 'بيتزا جبنة كلاسيكية بصلصة طماطم منعشة وقشرة مقرمشة.',
  },
  { key: 'item_name_burger', en: 'Burger', ar: 'برجر' },
  {
    key: 'item_desc_burger',
    en: 'Juicy beef patty on a toasted bun with lettuce, tomato, and special sauce.',
    ar: 'قطعة لحم بقري طرية على خبز محمص مع خس وطماطم وصلصة خاصة.',
  },
  { key: 'item_name_salad', en: 'Salad', ar: 'سلطة' },
  {
    key: 'item_desc_salad',
    en: 'Fresh greens and vegetables with a light vinaigrette dressing.',
    ar: 'مزيج طازج من الخضروات الورقية وصلصة الخل الخفيفة.',
  },
  { key: 'item_name_pasta', en: 'Pasta Aglio e Olio', ar: 'باستا أليو إي أوليو' },
  {
    key: 'item_desc_pasta',
    en: 'Classic Italian pasta tossed with garlic, olive oil, and mild chili flakes.',
    ar: 'طبق باستا إيطالي كلاسيكي بالثوم وزيت الزيتون.',
  },
  { key: 'item_name_sandwich', en: 'Club Sandwich', ar: 'كلوب ساندويتش' },
  {
    key: 'item_desc_sandwich',
    en: 'Toasted triple-decker club sandwich with smoked turkey, lettuce, and tomato.',
    ar: 'كلوب ساندويتش محمص بالديك الرومي المدخن والخس والطماطم.',
  },
  { key: 'item_name_soup', en: 'Soup of the Day', ar: 'شوربة اليوم' },
  {
    key: 'item_desc_soup',
    en: 'Warm, comforting seasonal soup prepared fresh every morning.',
    ar: 'شوربة دافئة ومريحة تُحضّر طازجة كل صباح.',
  },
  { key: 'item_name_cake', en: 'Cake Slice', ar: 'شريحة كيك' },
  {
    key: 'item_desc_cake',
    en: 'Rich chocolate cake slice layered with smooth cocoa frosting.',
    ar: 'شريحة كيك شوكولاتة غنية بطبقة كريمة ناعمة.',
  },
  { key: 'item_name_coffee', en: 'Coffee', ar: 'قهوة' },
  {
    key: 'item_desc_coffee',
    en: 'Rich, aromatic roasted coffee blend to power your study break.',
    ar: 'مزيج قهوة غني وعطري مثالي لاستراحتك الدراسية.',
  },
  { key: 'item_name_juice', en: 'Orange Juice', ar: 'عصير برتقال' },
  {
    key: 'item_desc_juice',
    en: 'Freshly pressed orange juice packed with natural vitamin C.',
    ar: 'عصير برتقال طازج غني بفيتامين سي الطبيعي.',
  },
  { key: 'item_name_cookies', en: 'Cookies', ar: 'كوكيز' },
  {
    key: 'item_desc_cookies',
    en: 'Freshly baked chewy chocolate chip cookies.',
    ar: 'كوكيز برقائق الشوكولاتة مخبوزة طازجة.',
  },
  { key: 'item_name_croissant', en: 'Croissant', ar: 'كرواسون' },
  {
    key: 'item_desc_croissant',
    en: 'Golden, flaky all-butter croissant baked fresh daily.',
    ar: 'كرواسون ذهبي هش بالزبدة يُخبز طازجاً يومياً.',
  },
  { key: 'item_name_muffin', en: 'Muffin', ar: 'مافن' },
  {
    key: 'item_desc_muffin',
    en: 'Soft, moist bakery muffin ideal with morning coffee.',
    ar: 'مافن طري ولذيذ مثالي مع قهوة الصباح.',
  },
  { key: 'item_name_fries', en: 'French Fries', ar: 'بطاطس مقلية' },
  {
    key: 'item_desc_fries',
    en: 'Crispy golden french fries lightly seasoned with sea salt.',
    ar: 'بطاطس مقلية ذهبية مقرمشة متبلة بملح البحر.',
  },
  { key: 'item_name_soda', en: 'Soda', ar: 'صودا' },
  {
    key: 'item_desc_soda',
    en: 'Chilled sparkling soda to refresh between classes.',
    ar: 'مشروب غازي بارد ومنعش بين الحصص.',
  },
  { key: 'item_name_chips', en: 'Potato Chips', ar: 'رقائق البطاطس' },
  {
    key: 'item_desc_chips',
    en: 'Crisp kettle-cooked potato chips.',
    ar: 'رقائق بطاطس مقرمشة وخفيفة.',
  },
  { key: 'item_name_onionrings', en: 'Onion Rings', ar: 'حلقات بصل' },
  {
    key: 'item_desc_onionrings',
    en: 'Crispy battered onion rings fried to a golden crunch.',
    ar: 'حلقات بصل مقرمشة ومقلية حتى اللون الذهبي.',
  },

  { key: 'bundle_lunch_deal_name', en: 'Lunch Power Deal', ar: 'عرض الغداء القوي' },
  {
    key: 'bundle_lunch_deal_desc',
    en: 'Grab a Pizza, Salad, and Soda together and save!',
    ar: 'احصل على بيتزا وسلطة وصودا معاً ووفر!',
  },
  { key: 'bundle_sweet_treat_name', en: 'Sweet Treat Bundle', ar: 'حزمة الحلوى اللذيذة' },
  {
    key: 'bundle_sweet_treat_desc',
    en: 'Indulge with Cake, Coffee, and a Croissant at a special price.',
    ar: 'دلل نفسك بالكيك والقهوة والكرواسون بسعر خاص.',
  },
  { key: 'suggestion_burger_combo_name', en: 'Classic Combo', ar: 'كومبو كلاسيك' },
  {
    key: 'suggestion_burger_combo_desc',
    en: 'The perfect trio: Burger, Fries, and Soda.',
    ar: 'الثلاثي المثالي: برجر، بطاطس، وصودا.',
  },
  { key: 'suggestion_coffee_break_name', en: 'Coffee Break', ar: 'استراحة قهوة' },
  {
    key: 'suggestion_coffee_break_desc',
    en: 'Relax with a warm Coffee and a soft Muffin.',
    ar: 'استرخِ مع قهوة دافئة ومافن طري.',
  },
  { key: 'suggestion_lunch_light_name', en: 'Light Lunch', ar: 'غداء خفيف' },
  {
    key: 'suggestion_lunch_light_desc',
    en: 'A healthy and refreshing Salad paired with Juice.',
    ar: 'سلطة صحية ومنعشة مع عصير.',
  },
];

export async function seedDatabase(db: DbClient, options: SeedOptions = {}): Promise<SeedSummary> {
  const nodeEnv = options.nodeEnv ?? 'development';
  const includeDemoData = options.includeDemoData ?? nodeEnv !== 'production';

  const summary: SeedSummary = {
    usersInserted: 0,
    categoriesInserted: 0,
    productsInserted: 0,
    bundlesInserted: 0,
    bundleItemsInserted: 0,
    settingsInserted: 0,
    translationsInserted: 0,
    walletTransactionsInserted: 0,
  };

  return db.transaction(async (tx) => {
    const adminEmail = (options.bootstrapAdminEmail ?? 'admin@canteen.app').trim().toLowerCase();
    const adminPassword =
      options.bootstrapAdminPassword ?? (nodeEnv === 'production' ? undefined : 'admin123456');

    interface UserSeedSpec {
      email: string;
      password: string;
      role: 'admin' | 'staff' | 'student';
      profilePic: 'pic1' | 'pic2' | 'pic3';
      balanceMinor: number;
      seedWalletReason?: string;
    }

    const userSpecs: UserSeedSpec[] = [];
    if (adminPassword) {
      userSpecs.push({
        email: adminEmail,
        password: adminPassword,
        role: 'admin',
        profilePic: 'pic1',
        balanceMinor: 0,
      });
    } else {
      console.warn(
        'Skipping bootstrap admin creation in production because BOOTSTRAP_ADMIN_PASSWORD is unset.',
      );
    }

    if (includeDemoData) {
      userSpecs.push(
        {
          email: 'kitchen@canteen.app',
          password: 'staff123456',
          role: 'staff',
          profilePic: 'pic2',
          balanceMinor: 0,
        },
        {
          email: 'student@eva.edu',
          password: 'student123456',
          role: 'student',
          profilePic: 'pic2',
          balanceMinor: 20_000,
          seedWalletReason: 'Initial demo wallet credit',
        },
        {
          email: 'sara@eva.edu',
          password: 'student123456',
          role: 'student',
          profilePic: 'pic3',
          balanceMinor: 12_000,
          seedWalletReason: 'Initial demo wallet credit',
        },
      );
    }

    for (const spec of userSpecs) {
      const passwordHash = await hashScryptPassword(spec.password);
      const inserted = await tx
        .insert(users)
        .values({
          email: spec.email,
          passwordHash,
          role: spec.role,
          profilePic: spec.profilePic,
          balanceMinor: spec.balanceMinor,
        })
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id, balanceMinor: users.balanceMinor });

      const newUser = inserted[0];
      if (newUser) {
        summary.usersInserted += 1;
        if (newUser.balanceMinor > 0 && spec.seedWalletReason) {
          await tx.insert(walletTransactions).values({
            userId: newUser.id,
            actorUserId: newUser.id,
            deltaMinor: newUser.balanceMinor,
            balanceAfterMinor: newUser.balanceMinor,
            reason: spec.seedWalletReason,
            actorType: 'seed',
          });
          summary.walletTransactionsInserted += 1;
        }
      }
    }

    const defaultSettings: ReadonlyArray<{ key: string; value: unknown }> = [
      { key: 'canteen_open', value: true },
      { key: 'payment_methods', value: { cash: true, card: true, wallet: true } },
      { key: 'catalog_version', value: 1 },
    ];

    for (const setting of defaultSettings) {
      const inserted = await tx
        .insert(appSettings)
        .values({ key: setting.key, value: setting.value })
        .onConflictDoNothing({ target: appSettings.key })
        .returning({ id: appSettings.id });
      if (inserted.length > 0) {
        summary.settingsInserted += 1;
      }
    }

    for (const trans of SEED_TRANSLATIONS) {
      const inserted = await tx
        .insert(translations)
        .values({
          key: trans.key,
          en: trans.en,
          ar: trans.ar,
          extraLanguages: {},
        })
        .onConflictDoNothing({ target: translations.key })
        .returning({ id: translations.id });
      if (inserted.length > 0) {
        summary.translationsInserted += 1;
      }
    }

    if (!includeDemoData) {
      return summary;
    }

    const categoryIdBySlug = new Map<string, string>();
    for (const cat of SEED_CATEGORIES) {
      const inserted = await tx
        .insert(categories)
        .values({
          slug: cat.slug,
          nameKey: cat.nameKey,
          displayOrder: cat.displayOrder,
          isArchive: cat.isArchive,
        })
        .onConflictDoNothing({ target: categories.slug })
        .returning({ id: categories.id, slug: categories.slug });

      if (inserted[0]) {
        summary.categoriesInserted += 1;
        categoryIdBySlug.set(inserted[0].slug, inserted[0].id);
      } else {
        const existing = await tx
          .select({ id: categories.id })
          .from(categories)
          .where(eq(categories.slug, cat.slug))
          .limit(1);
        if (existing[0]) {
          categoryIdBySlug.set(cat.slug, existing[0].id);
        }
      }
    }

    const productIdBySlug = new Map<string, string>();
    for (const prod of SEED_PRODUCTS) {
      const categoryId = categoryIdBySlug.get(prod.categorySlug) ?? null;
      const inserted = await tx
        .insert(products)
        .values({
          slug: prod.slug,
          categoryId,
          nameKey: prod.nameKey,
          descriptionKey: prod.descriptionKey,
          priceMinor: prod.priceMinor,
          quantity: prod.quantity,
          isUnlimited: prod.isUnlimited,
          displayOrder: prod.displayOrder,
          imageUrl: '',
          isArchived: false,
        })
        .onConflictDoNothing({ target: products.slug })
        .returning({ id: products.id, slug: products.slug });

      if (inserted[0]) {
        summary.productsInserted += 1;
        productIdBySlug.set(inserted[0].slug, inserted[0].id);
      } else {
        const existing = await tx
          .select({ id: products.id })
          .from(products)
          .where(eq(products.slug, prod.slug))
          .limit(1);
        if (existing[0]) {
          productIdBySlug.set(prod.slug, existing[0].id);
        }
      }
    }

    for (const bundle of SEED_BUNDLES) {
      const inserted = await tx
        .insert(bundles)
        .values({
          slug: bundle.slug,
          nameKey: bundle.nameKey,
          descriptionKey: bundle.descriptionKey,
          discountPercent: bundle.discountPercent,
          isSuggestion: bundle.isSuggestion,
          isActive: true,
          displayOrder: bundle.displayOrder,
        })
        .onConflictDoNothing({ target: bundles.slug })
        .returning({ id: bundles.id });

      let bundleId = inserted[0]?.id;
      if (bundleId) {
        summary.bundlesInserted += 1;
      } else {
        const existing = await tx
          .select({ id: bundles.id })
          .from(bundles)
          .where(eq(bundles.slug, bundle.slug))
          .limit(1);
        bundleId = existing[0]?.id;
      }

      if (!bundleId) {
        continue;
      }

      for (let idx = 0; idx < bundle.productSlugs.length; idx += 1) {
        const productSlug = bundle.productSlugs[idx];
        if (!productSlug) continue;
        const productId = productIdBySlug.get(productSlug);
        if (!productId) continue;

        const insertedItem = await tx
          .insert(bundleItems)
          .values({
            bundleId,
            productId,
            requiredQuantity: 1,
            displayOrder: idx,
          })
          .onConflictDoNothing({ target: [bundleItems.bundleId, bundleItems.productId] })
          .returning({ bundleId: bundleItems.bundleId });

        if (insertedItem.length > 0) {
          summary.bundleItemsInserted += 1;
        }
      }
    }

    return summary;
  });
}

const seedEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().trim().optional(),
  DIRECT_URL: z.string().trim().optional(),
  DATABASE_SSL: z.enum(['auto', 'disable', 'require', 'verify-full']).default('auto'),
  BOOTSTRAP_ADMIN_EMAIL: z.email().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(8).optional(),
});

async function runCli(): Promise<void> {
  const parsed = seedEnvSchema.parse({
    ...process.env,
    BOOTSTRAP_ADMIN_EMAIL:
      process.env.BOOTSTRAP_ADMIN_EMAIL?.trim() === ''
        ? undefined
        : process.env.BOOTSTRAP_ADMIN_EMAIL,
    BOOTSTRAP_ADMIN_PASSWORD:
      process.env.BOOTSTRAP_ADMIN_PASSWORD?.trim() === ''
        ? undefined
        : process.env.BOOTSTRAP_ADMIN_PASSWORD,
  });

  const connectionString =
    (parsed.DIRECT_URL && parsed.DIRECT_URL.length > 0 ? parsed.DIRECT_URL : undefined) ??
    (parsed.DATABASE_URL && parsed.DATABASE_URL.length > 0 ? parsed.DATABASE_URL : undefined);

  if (!connectionString) {
    throw new Error('DATABASE_URL or DIRECT_URL must be set to seed the database.');
  }

  const pool = createDbPool(connectionString, {
    sslMode: parsed.DATABASE_SSL,
    nodeEnv: parsed.NODE_ENV,
    max: 2,
  });
  const db = createDbClient(pool);

  try {
    const summary = await seedDatabase(db, {
      nodeEnv: parsed.NODE_ENV,
      bootstrapAdminEmail: parsed.BOOTSTRAP_ADMIN_EMAIL,
      bootstrapAdminPassword: parsed.BOOTSTRAP_ADMIN_PASSWORD,
    });
    console.log(JSON.stringify({ event: 'database_seeded', summary }));
  } finally {
    await pool.end();
  }
}

const isExecutedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isExecutedDirectly) {
  runCli().catch((err: unknown) => {
    console.error('Database seed failed:', err);
    process.exit(1);
  });
}
