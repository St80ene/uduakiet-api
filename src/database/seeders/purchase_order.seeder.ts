import { AuditLogEntity } from './../../common/enum/audit_log.enum';
import { QueryRunner } from 'typeorm';
import { faker } from '@faker-js/faker';
import { randomUUID } from 'crypto';
import { Store } from '../../resources/stores/entities/store.entity';
import { Supplier } from '../../resources/suppliers/entities/supplier.entity';
import { ITenantUser } from './tenant.seeder';
import { AuditLogAction } from '../../common/enum/audit_log.enum';
import { BusinessBlueprint, ScaleMetrics } from './business.seeder';
import { PurchaseOrderStatus } from '../../resources/purchase_orders/entities/purchase_order.entity';
import { ProductSource } from '../../resources/product_sources/entities/product_source.entity';
import { AuditLog } from '../../observability/logging/audit_logs/entities/audit_log.entity';
import { MoneyUtil } from '../../common/utils/money.utils';

export async function seedPurchaseOrders(
  queryRunner: QueryRunner,
  businessId: string,
  bizBlueprint: BusinessBlueprint,
  storeSeedData: Partial<Store>[],
  supplierSeedData: Partial<Supplier>[],
  productSourcesSeedData: Partial<ProductSource>[],
  tenantUsers: ITenantUser[],
  tenantAdminUser: ITenantUser,
  currentScale: ScaleMetrics,
  auditLogBatch: Partial<AuditLog>[],
) {
  const poStatuses: PurchaseOrderStatus[] = Object.values(PurchaseOrderStatus);
  const poCountPerBusiness = currentScale.purchaseOrderCount ?? 10;

  // BIGINT UNSIGNED maximum.
  const MAX_BIGINT_UNSIGNED = 18446744073709551615n;

  // Filter product sources belonging to this business.
  const businessSources = productSourcesSeedData.filter(
    (src) => src.business_id === businessId,
  );

  if (
    businessSources.length === 0 ||
    supplierSeedData.length === 0 ||
    storeSeedData.length === 0 ||
    tenantUsers.length === 0
  ) {
    console.warn(
      `[Seeding] Skipping POs for "${bizBlueprint.display_name}": Missing product sources, suppliers, stores, or tenant users.`,
    );
    return;
  }

  // Keep only sources with valid supplier and product references.
  const validBusinessSources = businessSources.filter(
    (src) =>
      src.id && src.product_id && src.supplier_id && src.cost_price != null,
  );

  if (validBusinessSources.length === 0) {
    console.warn(
      `[Seeding] Skipping POs for "${bizBlueprint.display_name}": No valid product sources.`,
    );
    return;
  }

  // Prefer primary product sources.
  const primarySources = validBusinessSources.filter(
    (src) => src.is_primary === true,
  );

  for (let i = 0; i < poCountPerBusiness; i++) {
    const poId = randomUUID();

    const poNumber = `PO-${bizBlueprint.prefix}-2026-${String(i + 1).padStart(3, '0')}`;

    // Select source pool.
    const sourcePool =
      primarySources.length > 0 && faker.datatype.boolean(0.8)
        ? primarySources
        : validBusinessSources;

    const randomSource = faker.helpers.arrayElement(sourcePool);

    const supplierId = randomSource.supplier_id;

    const supplier = supplierSeedData.find((item) => item.id === supplierId);

    if (!supplier?.id) {
      console.warn(
        `[Seeding] Supplier ${supplierId} not found. Skipping ${poNumber}.`,
      );
      continue;
    }

    const status = faker.helpers.arrayElement(poStatuses);

    const store = faker.helpers.arrayElement(storeSeedData);

    const actingUser = faker.helpers.arrayElement(tenantUsers);

    if (!store.id || !actingUser.id) {
      console.warn(
        `[Seeding] Invalid store or tenant user. Skipping ${poNumber}.`,
      );
      continue;
    }

    // Retrieve all valid sources for the selected supplier.
    const validSourcesForSupplier = validBusinessSources
      .filter((src) => src.supplier_id === supplier.id)
      .sort(
        (a, b) => Number(b.is_primary === true) - Number(a.is_primary === true),
      );

    if (validSourcesForSupplier.length === 0) {
      continue;
    }

    // Determine sample size without exceeding available sources.
    const sampleSize = faker.number.int({
      min: 1,
      max: Math.min(5, validSourcesForSupplier.length),
    });

    const chosenSources = faker.helpers.arrayElements(
      validSourcesForSupplier,
      sampleSize,
    );

    // Accumulate monetary values using BigInt.
    let totalEstimatedCost = 0n;

    // Prepare purchase order line items.
    const poItemsData = chosenSources.map((source) => {
      const qtyOrdered = faker.number.int({
        min: 10,
        max: 100,
      });

      const qtyReceived =
        status === PurchaseOrderStatus.RECEIVED
          ? qtyOrdered
          : status === PurchaseOrderStatus.APPROVED
            ? Math.floor(qtyOrdered * 0.5)
            : 0;

      // cost_price is already stored in minor units.
      if (
        typeof source.cost_price !== 'string' ||
        !/^\d+$/.test(source.cost_price)
      ) {
        throw new Error(
          `[Seeding] Invalid cost price for product ${source.product_id}.`,
        );
      }

      const unitCost = BigInt(source.cost_price);

      if (!MoneyUtil.isPositive(unitCost)) {
        throw new Error(
          `[Seeding] Invalid or zero supplier cost for product ${source.product_id}.`,
        );
      }

      // Calculate line total using integer arithmetic.
      const totalCost = MoneyUtil.multiply(unitCost, qtyOrdered);

      if (unitCost > MAX_BIGINT_UNSIGNED || totalCost > MAX_BIGINT_UNSIGNED) {
        throw new Error(
          `[Seeding] Monetary value exceeds BIGINT UNSIGNED range for product ${source.product_id}.`,
        );
      }

      totalEstimatedCost = MoneyUtil.add(totalEstimatedCost, totalCost);

      return {
        id: randomUUID(),
        product_id: source.product_id!,
        quantity_requested: qtyOrdered,
        quantity_received: qtyReceived,
        estimated_unit_cost: unitCost.toString(),
        total_cost: totalCost.toString(),
      };
    });

    if (totalEstimatedCost > MAX_BIGINT_UNSIGNED) {
      throw new Error(
        `[Seeding] Purchase order total exceeds BIGINT UNSIGNED range for ${poNumber}.`,
      );
    }

    // ============================================================
    // HEADER INSERTION
    // ============================================================

    await queryRunner.query(
      `
        INSERT INTO purchase_orders (
          id,
          po_number,
          store_id,
          supplier_id,
          business_id,
          status,
          total_estimated_cost,
          created_by_id,
          approved_by_id
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        poId,
        poNumber,
        store.id,
        supplier.id,
        businessId,
        status,
        totalEstimatedCost.toString(),
        actingUser.id,
        status === PurchaseOrderStatus.APPROVED ||
        status === PurchaseOrderStatus.RECEIVED
          ? tenantAdminUser.id
          : null,
      ],
    );

    // ============================================================
    // LINE ITEMS INSERTION
    // ============================================================

    for (const item of poItemsData) {
      await queryRunner.query(
        `
          INSERT INTO purchase_order_items (
            id,
            purchase_order_id,
            product_id,
            quantity_requested,
            quantity_received,
            estimated_unit_cost,
            total_cost
          )
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
        [
          item.id,
          poId,
          item.product_id,
          item.quantity_requested,
          item.quantity_received,
          item.estimated_unit_cost,
          item.total_cost,
        ],
      );
    }

    // ============================================================
    // AUDIT LOGGING
    // ============================================================

    auditLogBatch.push({
      id: randomUUID(),
      business_id: businessId,
      store_id: store.id,
      user_id: actingUser.id,
      action: AuditLogAction.CREATE,
      entity: AuditLogEntity.PURCHASE_ORDER,
      entity_id: poId,
      old_value: null,
      new_value: {
        poNumber,
        status,
        totalEstimatedCost: totalEstimatedCost.toString(),
      },
      metadata: {
        ip: faker.internet.ip(),
        userAgent: faker.internet.userAgent(),
        reason: `Generated purchase order ${poNumber} with status ${status}`,
      },
    });
  }
}
