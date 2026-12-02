import { Injectable } from '@nestjs/common';
import {
  BaseReportQueryDto,
  CustomerAnalyticsQueryDto,
  ProductPerformanceQueryDto,
  ProfitReportQueryDto,
  RevenueReportQueryDto,
  TurnoverReportQueryDto,
  ValuationReportQueryDto,
} from './reports.dto';
import {
  CustomerLastPurchaseRow,
  NetItemRow,
  ProductBaselineRow,
  ProductDimRow,
  ReportsRepository,
  SkuLastSoldRow,
  VariantBaselineRow,
  VariantDimRow,
} from './reports.repository';

type ReportFilters = {
  start?: string;
  end?: string;
  asOf?: string;
  categoryId?: string | null;
  productId?: string | null;
  customerId?: string | null;
  branchId?: string | null;
  deadDays?: number;
};

type DateRange = {
  startDate: Date;
  endDateInclusive: Date;
  endDateExclusive: Date;
  startText: string;
  endText: string;
};

type SkuSnapshot = {
  sku: string;
  productId: string;
  variantId: string | null;
  variantLabel: string | null;
  productName: string;
  category: string;
  qtyOnHand: number;
  avgCost: number;
  inventoryValue: number;
  lastSoldDate: string | null;
  daysSinceSold: number | null;
};

type TurnoverSnapshot = {
  sku: string;
  productId: string;
  variantId: string | null;
  variantLabel: string | null;
  productName: string;
  category: string;
  unitsSold: number;
  openingQty: number;
  closingQty: number;
  avgInventory: number;
  turnoverRate: number;
  approxAvgInventory: boolean;
  lastSoldDate: string | null;
  daysSinceSold: number | null;
};

@Injectable()
export class ReportsService {
  private readonly currency = 'NGN';

  constructor(private readonly reportsRepository: ReportsRepository) {}

  async getRevenueReport(businessId: string, query: RevenueReportQueryDto) {
    const range = this.normalizeRange(query);
    const filters = this.pickFilters(query);
    const generatedAt = new Date().toISOString();

    const [netItems, variantDim] = await Promise.all([
      this.reportsRepository.fetchNetItems(businessId, range.startDate, range.endDateExclusive, filters),
      this.reportsRepository.fetchVariantDimension(businessId),
    ]);
    const sizeLabel = this.sizeLabeller(variantDim);

    const totals = this.aggregateTotals(netItems);
    const dailyMap = new Map<string, { revenue: number; saleIds: Set<string> }>();
    const categoryMap = new Map<string, number>();
    const productMap = new Map<string, { product: string; revenue: number; units: number }>();

    for (const row of netItems) {
      const daily = dailyMap.get(row.day) || { revenue: 0, saleIds: new Set<string>() };
      daily.revenue += row.netRevenue;
      daily.saleIds.add(row.saleId);
      dailyMap.set(row.day, daily);

      categoryMap.set(row.category, (categoryMap.get(row.category) || 0) + row.netRevenue);

      const productKey = this.sizeKey(row.productId, row.variantId, row.productName);
      const product = productMap.get(productKey) || {
        product: this.sizeName(row.productName, sizeLabel(row.variantId)),
        revenue: 0,
        units: 0,
      };
      product.revenue += row.netRevenue;
      product.units += row.netQty;
      productMap.set(productKey, product);
    }

    const revenueByDay = [...dailyMap.entries()]
      .map(([date, value]) => ({
        date,
        revenue: this.round(value.revenue),
        invoice_count: value.saleIds.size,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const revenueByCategory = [...categoryMap.entries()]
      .map(([category, revenue]) => ({
        category,
        revenue: this.round(revenue),
        share_pct: totals.revenue > 0 ? this.round((revenue / totals.revenue) * 100) : 0,
      }))
      .sort((a, b) => b.revenue - a.revenue);

    const topProducts = [...productMap.values()]
      .map((row) => ({
        product: row.product,
        revenue: this.round(row.revenue),
        units: this.round(row.units),
      }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 20);

    return {
      meta: this.buildMeta('revenue', generatedAt, {
        ...filters,
        start: range.startText,
        end: range.endText,
      }),
      kpis: {
        grossRevenue: this.round(totals.revenue),
        invoiceCount: totals.invoiceCount,
        averageOrderValue: totals.invoiceCount > 0 ? this.round(totals.revenue / totals.invoiceCount) : 0,
      },
      series: {
        revenueByDay,
      },
      tables: {
        revenueByDay,
        revenueByCategory,
        topProducts,
      },
    };
  }

  async getProfitReport(businessId: string, query: ProfitReportQueryDto) {
    const range = this.normalizeRange(query);
    const filters = this.pickFilters(query);
    const generatedAt = new Date().toISOString();

    const [netItems, variantDim] = await Promise.all([
      this.reportsRepository.fetchNetItems(businessId, range.startDate, range.endDateExclusive, filters),
      this.reportsRepository.fetchVariantDimension(businessId),
    ]);
    const sizeLabel = this.sizeLabeller(variantDim);

    const totals = this.aggregateTotals(netItems);
    const grossProfit = totals.revenue - totals.cost;
    const grossMarginPct = totals.revenue > 0 ? (grossProfit / totals.revenue) * 100 : 0;

    const profitByDayMap = new Map<string, number>();
    const byCategoryMap = new Map<string, { revenue: number; cost: number; profit: number }>();
    const byProductMap = new Map<string, { product: string; revenue: number; cost: number; profit: number }>();

    for (const row of netItems) {
      const profit = row.netRevenue - row.netCost;
      profitByDayMap.set(row.day, (profitByDayMap.get(row.day) || 0) + profit);

      const category = byCategoryMap.get(row.category) || { revenue: 0, cost: 0, profit: 0 };
      category.revenue += row.netRevenue;
      category.cost += row.netCost;
      category.profit += profit;
      byCategoryMap.set(row.category, category);

      const productKey = this.sizeKey(row.productId, row.variantId, row.productName);
      const product = byProductMap.get(productKey) || {
        product: this.sizeName(row.productName, sizeLabel(row.variantId)),
        revenue: 0,
        cost: 0,
        profit: 0,
      };
      product.revenue += row.netRevenue;
      product.cost += row.netCost;
      product.profit += profit;
      byProductMap.set(productKey, product);
    }

    const profitByDay = [...profitByDayMap.entries()]
      .map(([date, profit]) => ({ date, profit: this.round(profit) }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const productProfit = [...byProductMap.values()]
      .map((row) => ({
        product: row.product,
        revenue: this.round(row.revenue),
        cogs: this.round(row.cost),
        profit: this.round(row.profit),
        margin_pct: row.revenue > 0 ? this.round((row.profit / row.revenue) * 100) : 0,
      }))
      .sort((a, b) => b.profit - a.profit);

    const profitByCategory = [...byCategoryMap.entries()]
      .map(([category, row]) => ({
        category,
        revenue: this.round(row.revenue),
        cogs: this.round(row.cost),
        profit: this.round(row.profit),
        margin_pct: row.revenue > 0 ? this.round((row.profit / row.revenue) * 100) : 0,
      }))
      .sort((a, b) => b.profit - a.profit);

    return {
      meta: this.buildMeta('profit', generatedAt, {
        ...filters,
        start: range.startText,
        end: range.endText,
      }),
      kpis: {
        grossProfit: this.round(grossProfit),
        grossMarginPct: this.round(grossMarginPct),
      },
      series: {
        profitByDay,
      },
      tables: {
        topProductsByProfit: productProfit.slice(0, 20),
        worstProductsByProfit: [...productProfit].reverse().slice(0, 20),
        profitByCategory,
      },
    };
  }

  async getValuationReport(businessId: string, query: ValuationReportQueryDto) {
    const asOfDate = this.normalizeAsOf(query.asOf);
    const asOfExclusive = new Date(asOfDate.getTime() + 24 * 60 * 60 * 1000);
    const asOfText = this.toDateText(asOfDate);
    const filters = this.pickFilters(query);
    const deadDays = query.deadDays ?? 90;
    const generatedAt = new Date().toISOString();

    const [productDim, variantDim, variantBaselines, productBaselines, movements, lastSoldRows] = await Promise.all([
      this.reportsRepository.fetchProductDimension(businessId),
      this.reportsRepository.fetchVariantDimension(businessId),
      this.reportsRepository.fetchVariantBaselines(businessId),
      this.reportsRepository.fetchProductBaselines(businessId),
      this.reportsRepository.fetchInventoryMovements(businessId, asOfExclusive),
      this.reportsRepository.fetchLastSoldBySku(businessId),
    ]);

    const snapshots = this.buildInventorySnapshots({
      productDim,
      variantDim,
      variantBaselines,
      productBaselines,
      movements,
      asOfDate,
      lastSoldRows,
      filters,
    });

    const totalInventoryValue = snapshots.reduce((sum, row) => sum + row.inventoryValue, 0);
    const valueByCategoryMap = new Map<string, number>();
    let deadStockCount = 0;

    for (const row of snapshots) {
      valueByCategoryMap.set(row.category, (valueByCategoryMap.get(row.category) || 0) + row.inventoryValue);
      // Only sizes with something on the shelf can be dead stock; empty sizes are just sold out.
      if (row.qtyOnHand > 0 && (row.daysSinceSold === null || row.daysSinceSold >= deadDays)) {
        deadStockCount += 1;
      }
    }

    const valueByCategory = [...valueByCategoryMap.entries()]
      .map(([category, value]) => ({
        category,
        value: this.round(value),
      }))
      .sort((a, b) => b.value - a.value);

    const skuTable = snapshots
      .map((row) => ({
        part: this.sizeName(row.productName, row.variantLabel),
        category: row.category,
        qty_on_hand: this.round(row.qtyOnHand),
        avg_cost: this.round(row.avgCost),
        value: this.round(row.inventoryValue),
        last_sold_date: row.lastSoldDate,
        days_since_sold: row.daysSinceSold,
      }))
      .sort((a, b) => b.value - a.value);

    const deadStock = skuTable.filter(
      (row) =>
        row.qty_on_hand > 0 &&
        (row.days_since_sold === null || (typeof row.days_since_sold === 'number' && row.days_since_sold >= deadDays)),
    );

    return {
      meta: this.buildMeta('valuation', generatedAt, {
        ...filters,
        asOf: asOfText,
        deadDays,
      }),
      kpis: {
        totalInventoryValue: this.round(totalInventoryValue),
        deadStockCount,
        skuCount: skuTable.length,
      },
      series: {
        valueByCategory,
      },
      tables: {
        skuValuation: skuTable,
        valueByCategory,
        deadStock,
      },
    };
  }

  async getTurnoverReport(businessId: string, query: TurnoverReportQueryDto) {
    const range = this.normalizeRange(query);
    const filters = this.pickFilters(query);
    const deadDays = query.deadDays ?? 90;
    const generatedAt = new Date().toISOString();

    const [productDim, variantDim, variantBaselines, productBaselines, movements, lastSoldRows, netItems] = await Promise.all([
      this.reportsRepository.fetchProductDimension(businessId),
      this.reportsRepository.fetchVariantDimension(businessId),
      this.reportsRepository.fetchVariantBaselines(businessId),
      this.reportsRepository.fetchProductBaselines(businessId),
      this.reportsRepository.fetchInventoryMovements(businessId, range.endDateExclusive),
      this.reportsRepository.fetchLastSoldBySku(businessId),
      this.reportsRepository.fetchNetItems(businessId, range.startDate, range.endDateExclusive, filters),
    ]);

    const turnoverRows = this.buildTurnoverSnapshots({
      productDim,
      variantDim,
      variantBaselines,
      productBaselines,
      movements,
      netItems,
      startDate: range.startDate,
      endDateExclusive: range.endDateExclusive,
      lastSoldRows,
      filters,
    });

    const totalUnitsSold = turnoverRows.reduce((sum, row) => sum + row.unitsSold, 0);
    const totalAvgInventory = turnoverRows.reduce((sum, row) => sum + Math.max(row.avgInventory, 0), 0);
    const overallTurnover = totalAvgInventory > 0 ? totalUnitsSold / totalAvgInventory : 0;

    const deadStockAll = turnoverRows.filter(
      (row) =>
        row.closingQty > 0 &&
        (row.daysSinceSold === null || (typeof row.daysSinceSold === 'number' && row.daysSinceSold >= deadDays)),
    );
    const deadStockKeys = new Set(deadStockAll.map((row) => this.skuKey(row.productId, row.variantId)));
    const activeStockRows = turnoverRows.filter(
      (row) => row.closingQty > 0 && !deadStockKeys.has(this.skuKey(row.productId, row.variantId)),
    );

    const fastMovingAll = activeStockRows.filter((row) => row.turnoverRate >= 1).sort((a, b) => b.turnoverRate - a.turnoverRate);
    const slowMovingAll = activeStockRows.filter((row) => row.turnoverRate < 1).sort((a, b) => a.turnoverRate - b.turnoverRate);

    const fastMoving = fastMovingAll.slice(0, 30);
    const slowMoving = slowMovingAll.slice(0, 30);
    const deadStock = deadStockAll.sort((a, b) => (b.daysSinceSold || 0) - (a.daysSinceSold || 0));

    return {
      meta: this.buildMeta('turnover', generatedAt, {
        ...filters,
        start: range.startText,
        end: range.endText,
        deadDays,
      }),
      kpis: {
        overallTurnover: this.round(overallTurnover),
        fastMovingCount: fastMovingAll.length,
        slowMovingCount: slowMovingAll.length,
        deadStockCount: deadStockAll.length,
      },
      series: {
        turnoverBySku: turnoverRows
          .map((row) => ({
            sku: row.sku,
            part: this.sizeName(row.productName, row.variantLabel),
            turnover: this.round(row.turnoverRate),
          }))
          .sort((a, b) => b.turnover - a.turnover)
          .slice(0, 100),
      },
      tables: {
        fastMoving: fastMoving.map((row) => this.toTurnoverTableRow(row)),
        slowMoving: slowMoving.map((row) => this.toTurnoverTableRow(row)),
        deadStock: deadStock.map((row) => this.toTurnoverTableRow(row)),
      },
    };
  }

  async getProductPerformanceReport(businessId: string, query: ProductPerformanceQueryDto) {
    const range = this.normalizeRange(query);
    const filters = this.pickFilters(query);
    const generatedAt = new Date().toISOString();

    const [netItems, returnItems, variantDim] = await Promise.all([
      this.reportsRepository.fetchNetItems(businessId, range.startDate, range.endDateExclusive, filters),
      this.reportsRepository.fetchReturnItems(businessId, range.startDate, range.endDateExclusive, filters),
      this.reportsRepository.fetchVariantDimension(businessId),
    ]);
    const sizeLabel = this.sizeLabeller(variantDim);
    // A return line may carry only the size's label; find its size id so it joins the sale's row.
    const variantIdByLabel = new Map(variantDim.map((v) => [`${v.productId}|${v.label}`, v.variantId] as const));

    const byProduct = new Map<
      string,
      {
        product: string;
        units: number;
        revenue: number;
        profit: number;
        returns: number;
      }
    >();

    for (const row of netItems) {
      if (!row.productId) continue;
      const key = this.sizeKey(row.productId, row.variantId, row.productName);
      const current = byProduct.get(key) || {
        product: this.sizeName(row.productName, sizeLabel(row.variantId)),
        units: 0,
        revenue: 0,
        profit: 0,
        returns: 0,
      };
      current.units += row.netQty;
      current.revenue += row.netRevenue;
      current.profit += row.netRevenue - row.netCost;
      byProduct.set(key, current);
    }

    for (const row of returnItems) {
      if (!row.productId) continue;
      const variantId =
        row.variantId || (row.variantLabel ? variantIdByLabel.get(`${row.productId}|${row.variantLabel}`) || null : null);
      const key = this.sizeKey(row.productId, variantId, row.productName);
      const current = byProduct.get(key) || {
        product: this.sizeName(row.productName, sizeLabel(variantId) || row.variantLabel),
        units: 0,
        revenue: 0,
        profit: 0,
        returns: 0,
      };
      current.returns += row.returnQty;
      byProduct.set(key, current);
    }

    const products = [...byProduct.values()];
    const byUnits = [...products]
      .map((row) => ({
        product: row.product,
        units_sold: this.round(row.units),
        revenue: this.round(row.revenue),
        profit: this.round(row.profit),
      }))
      .sort((a, b) => b.units_sold - a.units_sold);

    const byRevenue = [...products]
      .map((row) => ({
        product: row.product,
        revenue: this.round(row.revenue),
        units_sold: this.round(row.units),
        profit: this.round(row.profit),
      }))
      .sort((a, b) => b.revenue - a.revenue);

    const returnCounts = [...products]
      .filter((row) => row.returns > 0)
      .map((row) => ({
        product: row.product,
        return_count: this.round(row.returns),
      }))
      .sort((a, b) => b.return_count - a.return_count);

    const bestSeller = byUnits[0];
    const topRevenue = byRevenue[0];

    return {
      meta: this.buildMeta('product-performance', generatedAt, {
        ...filters,
        start: range.startText,
        end: range.endText,
      }),
      kpis: {
        bestSellerUnits: bestSeller?.units_sold || 0,
        topRevenueProduct: topRevenue?.product || null,
        topRevenueValue: topRevenue?.revenue || 0,
      },
      series: {
        topByUnits: byUnits.slice(0, 20),
        topByRevenue: byRevenue.slice(0, 20),
      },
      tables: {
        unitsSoldByProduct: byUnits,
        revenueByProduct: byRevenue,
        returnCounts,
      },
    };
  }

  async getCustomerAnalyticsReport(businessId: string, query: CustomerAnalyticsQueryDto) {
    const range = this.normalizeRange(query);
    const filters = this.pickFilters(query);
    const generatedAt = new Date().toISOString();

    const [netItems, lastPurchaseRows] = await Promise.all([
      this.reportsRepository.fetchNetItems(businessId, range.startDate, range.endDateExclusive, filters),
      this.reportsRepository.fetchLastPurchaseByCustomer(businessId),
    ]);

    const saleMap = new Map<
      string,
      {
        saleId: string;
        customerKey: string;
        customerId: string | null;
        customerName: string;
        revenue: number;
      }
    >();

    for (const row of netItems) {
      const customerName = this.normalizeCustomerName(row.customerName);
      const customerKey = this.customerNameKey(customerName);
      const current = saleMap.get(row.saleId) || {
        saleId: row.saleId,
        customerKey,
        customerId: row.customerId,
        customerName,
        revenue: 0,
      };
      current.revenue += row.netRevenue;
      saleMap.set(row.saleId, current);
    }

    const customerMap = new Map<
      string,
      {
        customer: string;
        customerIds: Set<string>;
        orderCount: number;
        spend: number;
      }
    >();

    for (const sale of saleMap.values()) {
      const current = customerMap.get(sale.customerKey) || {
        customer: sale.customerName,
        customerIds: new Set<string>(),
        orderCount: 0,
        spend: 0,
      };
      if (sale.customerId) {
        current.customerIds.add(sale.customerId);
      }
      current.orderCount += 1;
      current.spend += sale.revenue;
      customerMap.set(sale.customerKey, current);
    }

    const customers = [...customerMap.entries()].map(([key, value]) => ({
      key,
      customer: value.customer,
      customerId: value.customerIds.size === 1 ? [...value.customerIds][0] : null,
      orderCount: value.orderCount,
      spend: value.spend,
    }));
    const totalCustomers = customers.length;
    const repeatCustomers = customers.filter((row) => row.orderCount > 1).length;
    const totalSpend = customers.reduce((sum, row) => sum + row.spend, 0);
    const avgSpendPerCustomer = totalCustomers > 0 ? totalSpend / totalCustomers : 0;

    const topCustomers = [...customers]
      .map((row) => ({
        customer: row.customer,
        customer_id: row.customerId,
        spend: this.round(row.spend),
        order_count: row.orderCount,
      }))
      .sort((a, b) => b.spend - a.spend)
      .slice(0, 20);

    const customerFrequency = [...customers]
      .map((row) => ({
        customer: row.customer,
        customer_id: row.customerId,
        order_count: row.orderCount,
        spend: this.round(row.spend),
      }))
      .sort((a, b) => b.order_count - a.order_count || b.spend - a.spend);

    const recencyBuckets = this.buildRecencyBuckets(
      lastPurchaseRows,
      range.endDateInclusive,
      filters.customerId || null,
    );

    return {
      meta: this.buildMeta('customer-analytics', generatedAt, {
        ...filters,
        start: range.startText,
        end: range.endText,
      }),
      kpis: {
        totalCustomers,
        repeatCustomers,
        avgSpendPerCustomer: this.round(avgSpendPerCustomer),
      },
      series: {
        recencyBuckets,
      },
      tables: {
        topCustomersBySpend: topCustomers,
        customerFrequency,
        recencyBuckets,
      },
    };
  }

  private buildMeta(reportType: string, generatedAt: string, filters: ReportFilters) {
    return {
      reportType,
      generatedAt,
      filters,
      currency: this.currency,
    };
  }

  private normalizeRange(query: BaseReportQueryDto): DateRange {
    const endDateInclusive = query.end ? this.parseDateAtUtcStart(query.end) : this.todayAtUtcStart();
    const defaultStart = new Date(endDateInclusive.getTime() - 29 * 24 * 60 * 60 * 1000);
    const startDate = query.start ? this.parseDateAtUtcStart(query.start) : defaultStart;

    const from = startDate.getTime() <= endDateInclusive.getTime() ? startDate : endDateInclusive;
    const to = startDate.getTime() <= endDateInclusive.getTime() ? endDateInclusive : startDate;

    return {
      startDate: from,
      endDateInclusive: to,
      endDateExclusive: new Date(to.getTime() + 24 * 60 * 60 * 1000),
      startText: this.toDateText(from),
      endText: this.toDateText(to),
    };
  }

  private normalizeAsOf(raw?: string): Date {
    return raw ? this.parseDateAtUtcStart(raw) : this.todayAtUtcStart();
  }

  private pickFilters(query: {
    categoryId?: string;
    productId?: string;
    customerId?: string;
    branchId?: string;
  }): ReportFilters {
    return {
      categoryId: this.cleanText(query.categoryId),
      productId: this.cleanText(query.productId),
      customerId: this.cleanText(query.customerId),
      branchId: this.cleanText(query.branchId),
    };
  }

  private cleanText(value?: string): string | null {
    if (!value) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private aggregateTotals(rows: NetItemRow[]) {
    const saleIds = new Set<string>();
    let revenue = 0;
    let cost = 0;
    for (const row of rows) {
      saleIds.add(row.saleId);
      revenue += row.netRevenue;
      cost += row.netCost;
    }
    return {
      revenue,
      cost,
      invoiceCount: saleIds.size,
    };
  }

  private buildInventorySnapshots(params: {
    productDim: ProductDimRow[];
    variantDim: VariantDimRow[];
    variantBaselines: VariantBaselineRow[];
    productBaselines: ProductBaselineRow[];
      movements: Array<{
        productId: string;
      variantId: string | null;
      variantLabel: string | null;
      qtyDelta: number;
      unitCost: number | null;
      createdAt: string;
      }>;
      asOfDate: Date;
      lastSoldRows: SkuLastSoldRow[];
      filters: ReportFilters;
    }): SkuSnapshot[] {
    const {
      productDim,
      variantDim,
      variantBaselines,
      productBaselines,
      movements,
      asOfDate,
      lastSoldRows,
      filters,
    } = params;

    const productMap = new Map<string, ProductDimRow>();
    const variantMap = new Map<string, VariantDimRow>();
    const productsWithVariants = new Set<string>();

    for (const row of productDim) {
      productMap.set(row.productId, row);
    }
    for (const row of variantDim) {
      variantMap.set(row.variantId, row);
      productsWithVariants.add(row.productId);
    }

    const lastSoldBySku = new Map<string, string>();
    for (const row of lastSoldRows) {
      if (!row.productId) continue;
      const key = this.skuKey(row.productId, row.variantId);
      lastSoldBySku.set(key, row.lastSoldAt);
    }

    type WorkingState = {
      productId: string;
      variantId: string | null;
      variantLabel: string | null;
      qtyOnHand: number;
      weightedQty: number;
      weightedCost: number;
    };

    const states = new Map<string, WorkingState>();
    // "As of" a date means up to the end of that day. Using the start of the day left out
    // everything recorded on the as-of date itself (on a new shop, that was all of its stock).
    const asOfMs = asOfDate.getTime() + 24 * 60 * 60 * 1000 - 1;

    const ensureState = (productId: string, variantId: string | null, variantLabel: string | null): WorkingState => {
      const key = this.skuKey(productId, variantId);
      let state = states.get(key);
      if (!state) {
        state = {
          productId,
          variantId,
          variantLabel,
          qtyOnHand: 0,
          weightedQty: 0,
          weightedCost: 0,
        };
        states.set(key, state);
      } else if (!state.variantLabel && variantLabel) {
        state.variantLabel = variantLabel;
      }
      return state;
    };

    for (const baseline of variantBaselines) {
      if (new Date(baseline.createdAt).getTime() > asOfMs) continue;
      const state = ensureState(
        baseline.productId,
        baseline.variantId,
        variantMap.get(baseline.variantId)?.label || 'STD',
      );
      state.qtyOnHand += baseline.quantity;

      const product = productMap.get(baseline.productId);
      const fallbackCost = product?.costPrice || 0;
      if (baseline.quantity > 0) {
        state.weightedQty += baseline.quantity;
        state.weightedCost += baseline.quantity * fallbackCost;
      }
    }

    for (const baseline of productBaselines) {
      if (productsWithVariants.has(baseline.productId)) continue;
      if (new Date(baseline.createdAt).getTime() > asOfMs) continue;

      const state = ensureState(baseline.productId, null, null);
      state.qtyOnHand += baseline.quantity;

      const product = productMap.get(baseline.productId);
      const fallbackCost = product?.costPrice || 0;
      if (baseline.quantity > 0) {
        state.weightedQty += baseline.quantity;
        state.weightedCost += baseline.quantity * fallbackCost;
      }
    }

    for (const movement of movements) {
      const movementMs = new Date(movement.createdAt).getTime();
      if (movementMs > asOfMs) continue;

      const variantLabel = movement.variantId
        ? variantMap.get(movement.variantId)?.label || movement.variantLabel || null
        : null;
      const state = ensureState(movement.productId, movement.variantId, variantLabel);
      state.qtyOnHand += movement.qtyDelta;

      if (movement.qtyDelta > 0) {
        const product = productMap.get(movement.productId);
        const fallbackCost = product?.costPrice || 0;
        const costToUse = movement.unitCost ?? fallbackCost;
        state.weightedQty += movement.qtyDelta;
        state.weightedCost += movement.qtyDelta * costToUse;
      }
    }

    const snapshots: SkuSnapshot[] = [];
    for (const state of states.values()) {
      const product = productMap.get(state.productId);
      const category = product?.category || 'other';
      const productName = product?.productName || 'Unknown product';
      const avgCost =
        state.weightedQty > 0 ? state.weightedCost / state.weightedQty : product?.costPrice || 0;
      // A size sold below zero has nothing on the shelf: it counts as zero, not as negative money.
      const inventoryValue = Math.max(0, state.qtyOnHand) * avgCost;
      const sku = this.formatSku(state.productId, state.variantId, state.variantLabel);
      const key = this.skuKey(state.productId, state.variantId);
      const lastSoldDate = lastSoldBySku.get(key) || null;
      const daysSinceSold = this.daysSince(lastSoldDate, asOfDate);

      if (filters.categoryId && category !== filters.categoryId.toLowerCase()) continue;
      if (filters.productId && state.productId !== filters.productId) continue;

      snapshots.push({
        sku,
        productId: state.productId,
        variantId: state.variantId,
        variantLabel: state.variantLabel,
        productName,
        category,
        qtyOnHand: state.qtyOnHand,
        avgCost,
        inventoryValue,
        lastSoldDate,
        daysSinceSold,
      });
    }

    return this.dropLegacyBaseRows(snapshots).sort((a, b) => b.inventoryValue - a.inventoryValue);
  }

  private buildTurnoverSnapshots(params: {
    productDim: ProductDimRow[];
    variantDim: VariantDimRow[];
    variantBaselines: VariantBaselineRow[];
    productBaselines: ProductBaselineRow[];
    movements: Array<{
      productId: string;
      variantId: string | null;
      variantLabel: string | null;
      qtyDelta: number;
      unitCost: number | null;
      createdAt: string;
    }>;
    netItems: NetItemRow[];
    startDate: Date;
      endDateExclusive: Date;
      lastSoldRows: SkuLastSoldRow[];
      filters: ReportFilters;
    }): TurnoverSnapshot[] {
    const {
      productDim,
      variantDim,
      variantBaselines,
      productBaselines,
      movements,
      netItems,
      startDate,
      endDateExclusive,
      lastSoldRows,
      filters,
    } = params;

    const productMap = new Map(productDim.map((row) => [row.productId, row] as const));
    const variantMap = new Map(variantDim.map((row) => [row.variantId, row] as const));
    const productsWithVariants = new Set(variantDim.map((row) => row.productId));

    const lastSoldBySku = new Map<string, string>();
    for (const row of lastSoldRows) {
      if (!row.productId) continue;
      lastSoldBySku.set(this.skuKey(row.productId, row.variantId), row.lastSoldAt);
    }

    type WorkingRow = {
      productId: string;
      variantId: string | null;
      variantLabel: string | null;
      openingQty: number;
      closingQty: number;
      unitsSold: number;
      hasOpeningSignal: boolean;
    };
    const rows = new Map<string, WorkingRow>();

    const ensure = (productId: string, variantId: string | null, variantLabel: string | null): WorkingRow => {
      const key = this.skuKey(productId, variantId);
      let row = rows.get(key);
      if (!row) {
        row = {
          productId,
          variantId,
          variantLabel,
          openingQty: 0,
          closingQty: 0,
          unitsSold: 0,
          hasOpeningSignal: false,
        };
        rows.set(key, row);
      } else if (!row.variantLabel && variantLabel) {
        row.variantLabel = variantLabel;
      }
      return row;
    };

    const startMs = startDate.getTime();
    const endMs = endDateExclusive.getTime();
    const endReference = new Date(endDateExclusive.getTime() - 1);

    for (const baseline of variantBaselines) {
      const ts = new Date(baseline.createdAt).getTime();
      if (ts >= endMs) continue;
      const row = ensure(
        baseline.productId,
        baseline.variantId,
        variantMap.get(baseline.variantId)?.label || 'STD',
      );
      if (ts < startMs) {
        row.openingQty += baseline.quantity;
        row.closingQty += baseline.quantity;
        row.hasOpeningSignal = true;
      } else {
        row.closingQty += baseline.quantity;
      }
    }

    for (const baseline of productBaselines) {
      if (productsWithVariants.has(baseline.productId)) continue;
      const ts = new Date(baseline.createdAt).getTime();
      if (ts >= endMs) continue;
      const row = ensure(baseline.productId, null, null);
      if (ts < startMs) {
        row.openingQty += baseline.quantity;
        row.closingQty += baseline.quantity;
        row.hasOpeningSignal = true;
      } else {
        row.closingQty += baseline.quantity;
      }
    }

    for (const movement of movements) {
      const ts = new Date(movement.createdAt).getTime();
      if (ts >= endMs) continue;
      const row = ensure(
        movement.productId,
        movement.variantId,
        movement.variantId
          ? variantMap.get(movement.variantId)?.label || movement.variantLabel || null
          : null,
      );
      if (ts < startMs) {
        row.openingQty += movement.qtyDelta;
        row.closingQty += movement.qtyDelta;
        row.hasOpeningSignal = true;
      } else {
        row.closingQty += movement.qtyDelta;
      }
    }

    for (const item of netItems) {
      if (!item.productId) continue;
      const row = ensure(
        item.productId,
        item.variantId,
        item.variantId ? variantMap.get(item.variantId)?.label || null : null,
      );
      row.unitsSold += item.netQty;
    }

    const snapshots: TurnoverSnapshot[] = [];
    for (const row of rows.values()) {
      const product = productMap.get(row.productId);
      const category = product?.category || 'other';
      const productName = product?.productName || 'Unknown product';
      const avgInventory = row.hasOpeningSignal
        ? (row.openingQty + row.closingQty) / 2
        : row.closingQty;
      const turnoverRate = avgInventory > 0 ? row.unitsSold / avgInventory : 0;
      const lastSoldDate = lastSoldBySku.get(this.skuKey(row.productId, row.variantId)) || null;
      const daysSinceSold = this.daysSince(lastSoldDate, endReference);

      if (filters.categoryId && category !== filters.categoryId.toLowerCase()) continue;
      if (filters.productId && row.productId !== filters.productId) continue;

      snapshots.push({
        sku: this.formatSku(row.productId, row.variantId, row.variantLabel),
        productId: row.productId,
        variantId: row.variantId,
        variantLabel: row.variantLabel,
        productName,
        category,
        unitsSold: row.unitsSold,
        openingQty: row.openingQty,
        closingQty: row.closingQty,
        avgInventory,
        turnoverRate,
        approxAvgInventory: !row.hasOpeningSignal,
        lastSoldDate,
        daysSinceSold,
      });
    }

    return this.dropLegacyBaseRows(snapshots).sort((a, b) => b.turnoverRate - a.turnoverRate);
  }

  private toTurnoverTableRow(row: TurnoverSnapshot) {
    return {
      part: this.sizeName(row.productName, row.variantLabel),
      category: row.category,
      units_sold: this.round(row.unitsSold),
      opening_qty: this.round(row.openingQty),
      closing_qty: this.round(row.closingQty),
      avg_inventory: this.round(row.avgInventory),
      turnover_rate: this.round(row.turnoverRate),
      avg_inventory_approx: row.approxAvgInventory,
      last_sold_date: row.lastSoldDate,
      days_since_sold: row.daysSinceSold,
    };
  }

  private todayAtUtcStart(): Date {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }

  private parseDateAtUtcStart(raw: string): Date {
    const dateText = raw.slice(0, 10);
    return new Date(`${dateText}T00:00:00.000Z`);
  }

  private toDateText(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  private round(value: number): number {
    return Number((Number.isFinite(value) ? value : 0).toFixed(2));
  }

  private productKey(productId: string | null, productName: string): string {
    return productId || `name:${productName.toLowerCase()}`;
  }

  private customerNameKey(customerName: string): string {
    return `name:${customerName.toLowerCase()}`;
  }

  private normalizeCustomerName(rawName: string | null | undefined): string {
    const normalized = (rawName || '').trim().replace(/\s+/g, ' ');
    if (!normalized) return 'Walk-in';
    const key = normalized.toLowerCase();
    if (key === 'walk in' || key === 'walk-in' || key === 'walkin') {
      return 'Walk-in';
    }
    return normalized;
  }

  private skuKey(productId: string, variantId: string | null): string {
    return variantId ? `variant:${variantId}` : `product:${productId}`;
  }

  private dropLegacyBaseRows<T extends { productId: string; variantId: string | null }>(rows: T[]): T[] {
    const productsWithVariantRows = new Set(rows.filter((row) => !!row.variantId).map((row) => row.productId));
    if (!productsWithVariantRows.size) return rows;
    return rows.filter((row) => !(row.variantId === null && productsWithVariantRows.has(row.productId)));
  }

  // Reports name the exact size a shop sells ("4D56 Conrod · 0.25"), not just the part.
  private sizeLabeller(variantDim: Array<{ variantId: string; label: string | null }>) {
    const labels = new Map(variantDim.map((v) => [v.variantId, v.label] as const));
    return (variantId: string | null): string | null => (variantId ? labels.get(variantId) || null : null);
  }

  private sizeKey(productId: string | null, variantId: string | null, productName: string): string {
    return `${this.productKey(productId, productName)}|${variantId || ''}`;
  }

  private sizeName(productName: string, label: string | null | undefined): string {
    return label ? `${productName} · ${label}` : productName;
  }

  private formatSku(productId: string, variantId: string | null, variantLabel: string | null): string {
    if (!variantId) return productId;
    if (variantLabel) return `${productId}:${variantLabel}`;
    return `${productId}:${variantId.slice(0, 8)}`;
  }

  private daysSince(lastDateIso: string | null, referenceDate: Date): number | null {
    if (!lastDateIso) return null;
    const lastDate = new Date(lastDateIso);
    if (Number.isNaN(lastDate.getTime())) return null;
    const ms = referenceDate.getTime() - lastDate.getTime();
    return Math.max(0, Math.floor(ms / (24 * 60 * 60 * 1000)));
  }

  private buildRecencyBuckets(
    rows: CustomerLastPurchaseRow[],
    referenceDate: Date,
    customerIdFilter: string | null,
  ) {
    const bucketMap = new Map<string, number>([
      ['0-7', 0],
      ['8-30', 0],
      ['31-90', 0],
      ['90+', 0],
    ]);

    const latestByCustomer = new Map<string, string | null>();

    for (const row of rows) {
      if (customerIdFilter && row.customerId !== customerIdFilter) continue;
      const customerKey = this.customerNameKey(this.normalizeCustomerName(row.customerName));
      const existing = latestByCustomer.get(customerKey);
      if (!existing) {
        latestByCustomer.set(customerKey, row.lastPurchaseAt);
        continue;
      }
      const existingMs = new Date(existing).getTime();
      const nextMs = new Date(row.lastPurchaseAt).getTime();
      if (Number.isFinite(nextMs) && (!Number.isFinite(existingMs) || nextMs > existingMs)) {
        latestByCustomer.set(customerKey, row.lastPurchaseAt);
      }
    }

    for (const lastPurchaseAt of latestByCustomer.values()) {
      const days = this.daysSince(lastPurchaseAt, referenceDate);
      if (days === null) {
        bucketMap.set('90+', (bucketMap.get('90+') || 0) + 1);
        continue;
      }
      if (days <= 7) {
        bucketMap.set('0-7', (bucketMap.get('0-7') || 0) + 1);
      } else if (days <= 30) {
        bucketMap.set('8-30', (bucketMap.get('8-30') || 0) + 1);
      } else if (days <= 90) {
        bucketMap.set('31-90', (bucketMap.get('31-90') || 0) + 1);
      } else {
        bucketMap.set('90+', (bucketMap.get('90+') || 0) + 1);
      }
    }

    return [...bucketMap.entries()].map(([bucket, customers]) => ({ bucket, customers }));
  }
}
