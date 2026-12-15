import {
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
  HttpException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, In, Brackets } from 'typeorm';
import { CreatePurchaseOrderDto } from './dto/create-purchase_order.dto';
import {
  ReceivePurchaseOrderDto,
  UpdatePurchaseOrderDto,
} from './dto/update-purchase_order.dto';
import {
  PurchaseOrder,
  PurchaseOrderRawRow,
  PurchaseOrderStatus,
} from './entities/purchase_order.entity';
import { PurchaseOrderItem } from './entities/purchase_order_item.entity';
import {
  PaginationMeta,
  PurchaseOrderPaginationQueryDto,
  PurchaseOrderSortFields,
} from '../../common/dto/pagination-query.dto';
import { Product } from '../products/entities/product.entity';
import { DashboardCard } from '../dashboard/interfaces/initial_interface';
import {
  ApiResponse,
  successResponse,
} from '../../common/utils/response.utils';
import { Store } from '../stores/entities/store.entity';
import { User } from '../users/entities/user.entity';
import { Stock } from '../stocks/entities/stock.entity';
import {
  StockMovement,
  StockMovementDirection,
  StockMovementType,
} from '../stock_movements/entities/stock_movement.entity';
import { ProductSource } from '../product_sources/entities/product_source.entity';
import { Supplier } from '../suppliers/entities/supplier.entity';
import { createHash, randomUUID } from 'node:crypto';
import { Business } from '../business/entities/business.entity';
import { MoneyUtil } from '../../common/utils/money.utils';
import { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  Idempotency,
  IdempotencyStatus,
} from '../idempotency/entities/idempotency.entity';

export interface IProductPurchaseHistory {
  purchase_order_id: string;
  po_number: string;
  status: PurchaseOrderStatus;
  supplier_name: string;
  store_name: string;
  quantity_requested: number;
  quantity_received: number;
  unit_cost: number;
  total_cost: number;
  purchased_at: Date;
}

export type getProductPurchaseHistoryResponse = Promise<
  ApiResponse<{
    history: IProductPurchaseHistory[];
    meta: PaginationMeta;
  }>
>;

@Injectable()
export class PurchaseOrdersService {
  constructor(
    @InjectRepository(PurchaseOrder)
    private readonly purchaseOrderRepository: Repository<PurchaseOrder>,

    private readonly dataSource: DataSource,
  ) {}

  // CREATE: Generate a new Purchase Order with nested items
  async create(
    createPoDto: CreatePurchaseOrderDto,
    creatorId: string,
    businessId: string,
    storeId: string,
    idempotencyKey: string,
  ): Promise<ApiResponse<null>> {
    const { items } = createPoDto;

    if (!businessId) {
      throw new BadRequestException('Business is required.');
    }

    if (!storeId) {
      throw new BadRequestException('A destination store is required.');
    }

    if (!items?.length) {
      throw new BadRequestException(
        'A purchase order must contain at least one item.',
      );
    }

    const normalizedKey = idempotencyKey?.trim();

    if (!normalizedKey || normalizedKey.length > 36) {
      throw new BadRequestException('A valid idempotency key is required.');
    }

    const endpoint = '/purchase-orders';
    const operation = 'CREATE_PURCHASE_ORDERS';
    const httpMethod = 'POST';

    // Generate a deterministic payload hash.
    const payload_hash = this.generatePayloadHash(
      creatorId,
      storeId,
      createPoDto,
    );

    const queryRunner = this.dataSource.createQueryRunner();
    let transactionStarted = false;

    // MySQL BIGINT UNSIGNED maximum value.
    const MAX_BIGINT_UNSIGNED = 18446744073709551615n;

    try {
      await queryRunner.connect();
      await queryRunner.startTransaction();
      transactionStarted = true;

      const manager = queryRunner.manager;

      // Claim the idempotency key.
      // The unique database index prevents concurrent duplicate claims.
      const idempotencyRecord = manager.create(Idempotency, {
        business_id: businessId,
        idempotency_key: normalizedKey,
        endpoint,
        operation,
        http_method: httpMethod,
        payload_hash,
        status: IdempotencyStatus.PENDING,
        response_body: null,
        response_status: '0',
      });

      await manager.save(Idempotency, idempotencyRecord);

      // Validate business and currency.
      const business = await manager.findOne(Business, {
        where: { id: businessId },
      });

      if (!business) {
        throw new NotFoundException('Business not found.');
      }

      try {
        MoneyUtil.getMinorUnitDigits(business.currency);
      } catch {
        throw new BadRequestException(
          `Unsupported business currency: ${business.currency}.`,
        );
      }

      // Validate creator.
      const creator = await manager.findOne(User, {
        where: {
          id: creatorId,
          business_id: businessId,
        },
      });

      if (!creator) {
        throw new NotFoundException('Authorized creator not found.');
      }

      // Validate destination store.
      const store = await manager.findOne(Store, {
        where: {
          id: storeId,
          business_id: businessId,
        },
      });

      if (!store) {
        throw new NotFoundException('Store not found.');
      }

      // Prevent duplicate products.
      const productIds = [...new Set(items.map((item) => item.product_id))];

      if (productIds.length !== items.length) {
        throw new BadRequestException(
          'Duplicate products found in line items.',
        );
      }

      // Validate products belong to this business.
      const products = await manager.find(Product, {
        where: {
          id: In(productIds),
          business_id: businessId,
        },
      });

      if (products.length !== productIds.length) {
        throw new BadRequestException(
          'One or more products do not belong to this business.',
        );
      }

      // Retrieve primary suppliers belonging to this business.
      const primarySources = await manager.find(ProductSource, {
        where: {
          product_id: In(productIds),
          business_id: businessId,
          is_primary: true,
        },
      });

      const sourceByProduct = new Map<string, ProductSource>();

      for (const source of primarySources) {
        if (sourceByProduct.has(source.product_id)) {
          const product = products.find(
            (item) => item.id === source.product_id,
          );

          throw new BadRequestException(
            `Product "${product?.name ?? source.product_id}" has multiple primary suppliers.`,
          );
        }

        sourceByProduct.set(source.product_id, source);
      }

      const missingSourceIds = productIds.filter(
        (id) => !sourceByProduct.has(id),
      );

      if (missingSourceIds.length) {
        throw new BadRequestException(
          `No primary supplier configured for: ${missingSourceIds.join(', ')}`,
        );
      }

      // Validate suppliers.
      const supplierIds = [
        ...new Set(primarySources.map((source) => source.supplier_id)),
      ];

      const suppliers = await manager.find(Supplier, {
        where: {
          id: In(supplierIds),
          business_id: businessId,
        },
      });

      if (suppliers.length !== supplierIds.length) {
        throw new BadRequestException(
          'One or more configured suppliers do not belong to this business.',
        );
      }

      // Group purchase order items by supplier.
      const groupedItems = new Map<
        string,
        Array<{
          product_id: string;
          quantity_requested: number;
          estimated_unit_cost: string;
          total_cost: string;
        }>
      >();

      for (const item of items) {
        const source = sourceByProduct.get(item.product_id);

        if (!source) {
          throw new BadRequestException(
            `Supplier source not found for product "${item.product_id}".`,
          );
        }

        const quantity = item.quantity_requested;

        // Validate quantity.
        if (!Number.isSafeInteger(quantity) || quantity < 1) {
          throw new BadRequestException(
            `Invalid requested quantity for product "${item.product_id}".`,
          );
        }

        // cost_price is already stored in minor units.
        if (
          typeof source.cost_price !== 'string' ||
          !/^\d+$/.test(source.cost_price)
        ) {
          throw new BadRequestException(
            `Invalid supplier cost for product "${item.product_id}".`,
          );
        }

        const unitCost = BigInt(source.cost_price);

        if (!MoneyUtil.isPositive(unitCost)) {
          throw new BadRequestException(
            `Supplier cost must be greater than zero for product "${item.product_id}".`,
          );
        }

        if (unitCost > MAX_BIGINT_UNSIGNED) {
          throw new BadRequestException(
            `Supplier cost exceeds the supported database range for product "${item.product_id}".`,
          );
        }

        // Calculate line total in minor units.
        const totalCost = MoneyUtil.multiply(unitCost, quantity);

        if (totalCost > MAX_BIGINT_UNSIGNED) {
          throw new BadRequestException(
            `Total cost exceeds the supported database range for product "${item.product_id}".`,
          );
        }

        const supplierItems = groupedItems.get(source.supplier_id) ?? [];

        supplierItems.push({
          product_id: item.product_id,
          quantity_requested: quantity,
          estimated_unit_cost: unitCost.toString(),
          total_cost: totalCost.toString(),
        });

        groupedItems.set(source.supplier_id, supplierItems);
      }

      // Create one draft purchase order per supplier.
      for (const [supplierId, orderItems] of groupedItems) {
        const totalEstimatedCost = MoneyUtil.sum(
          orderItems.map((item) => BigInt(item.total_cost)),
        );

        if (totalEstimatedCost > MAX_BIGINT_UNSIGNED) {
          throw new BadRequestException(
            'Purchase order total exceeds the supported database range.',
          );
        }

        const purchaseOrder = manager.create(PurchaseOrder, {
          po_number: `PO-${Date.now()}-${randomUUID()
            .slice(0, 8)
            .toUpperCase()}`,
          supplier_id: supplierId,
          business_id: businessId,
          store_id: storeId,
          created_by_id: creator.id,
          status: PurchaseOrderStatus.DRAFT,
          total_estimated_cost: totalEstimatedCost.toString(),
        });

        const savedPo = await manager.save(PurchaseOrder, purchaseOrder);

        const poItems = orderItems.map((item) =>
          manager.create(PurchaseOrderItem, {
            purchase_order_id: savedPo.id,
            product_id: item.product_id,
            quantity_requested: item.quantity_requested,
            quantity_received: 0,
            estimated_unit_cost: item.estimated_unit_cost,
            total_cost: item.total_cost,
          }),
        );

        await manager.save(PurchaseOrderItem, poItems);
      }

      // Prepare the successful response.
      const createdCount = groupedItems.size;

      const response = successResponse(
        `${createdCount} draft purchase order${createdCount === 1 ? '' : 's'} created successfully.`,
        null,
      );

      // Mark the idempotency record as completed.
      await manager.update(
        Idempotency,
        { id: idempotencyRecord.id },
        {
          status: IdempotencyStatus.COMPLETED,
          response_body: response?.data ?? null,
          response_status: '200',
        },
      );

      // Commit everything together.
      await queryRunner.commitTransaction();
      transactionStarted = false;

      return response;
    } catch (error) {
      if (transactionStarted) {
        await queryRunner.rollbackTransaction();
        transactionStarted = false;
      }

      // Handle duplicate idempotency keys.
      if (this.isDuplicateKeyError(error)) {
        const existingRecord = await this.dataSource
          .getRepository(Idempotency)
          .findOne({
            where: {
              business_id: businessId,
              idempotency_key: normalizedKey,
              endpoint,
            },
          });

        if (existingRecord) {
          // Reject reuse of a key with a different payload.
          if (existingRecord.payload_hash !== payload_hash) {
            throw new ConflictException(
              'This idempotency key has already been used with a different request payload.',
            );
          }

          // Return the original successful response.
          if (existingRecord.status === IdempotencyStatus.COMPLETED) {
            return existingRecord.response_body as unknown as ApiResponse<null>;
          }

          // Prevent duplicate processing.
          if (existingRecord.status === IdempotencyStatus.PENDING) {
            throw new ConflictException(
              'A request with this idempotency key is currently being processed. Please retry shortly.',
            );
          }
        }
      }

      if (error instanceof HttpException) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to create purchase orders.',
      );
    } finally {
      await queryRunner.release();
    }
  }

  // READ ALL: Find matching orders
  async findAll(
    businessId: string,
    paginationQuery: PurchaseOrderPaginationQueryDto,
    storeId?: string,
  ): Promise<
    ApiResponse<{
      purchase_orders: PurchaseOrderRawRow[];
      meta: PaginationMeta;
    }>
  > {
    const {
      page = 1,
      limit = 10,
      search,
      order = 'DESC',
      sortBy = 'created_at',
    } = paginationQuery;

    const sortColumn = PurchaseOrderSortFields[sortBy] || 'created_at';
    const sortOrder = order?.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    const queryBuilder = this.purchaseOrderRepository
      .createQueryBuilder('purchase_order')
      .leftJoin('purchase_order.supplier', 'supplier')
      .select([
        'purchase_order.id AS id',
        'purchase_order.po_number AS po_number',
        'purchase_order.status AS status',
        'purchase_order.total_estimated_cost AS total_estimated_cost',
        'purchase_order.created_at AS created_at',
        'supplier.name AS supplier_name',
      ])
      .addSelect((subQuery) => {
        return subQuery
          .select('COUNT(item.id)')
          .from('purchase_order_items', 'item')
          .where('item.purchase_order_id = purchase_order.id');
      }, 'items_count')
      .where('purchase_order.business_id = :businessId', { businessId });

    if (storeId) {
      queryBuilder.andWhere('purchase_order.store_id = :storeId', {
        storeId,
      });
    }

    if (search) {
      queryBuilder.andWhere(
        new Brackets((qb) => {
          qb.where('purchase_order.po_number LIKE :search')
            .orWhere('purchase_order.status LIKE :search')
            .orWhere('supplier.name LIKE :search');
        }),
        { search: `%${search}%` },
      );
    }

    const orderByColumn =
      PurchaseOrderSortFields[sortColumn] ?? PurchaseOrderSortFields.created_at;

    const countQuery = queryBuilder.clone();

    const dataQuery = queryBuilder
      .orderBy(orderByColumn, sortOrder)
      .limit(limit)
      .offset((page - 1) * limit);

    const [rows, totalItems] = await Promise.all([
      dataQuery.getRawMany<PurchaseOrderRawRow>(),
      countQuery.getCount(),
    ]);

    const purchase_orders: PurchaseOrderRawRow[] = rows.map((row) => ({
      ...row,
      items_count: Number(row.items_count),
      total_estimated_cost: String(row.total_estimated_cost ?? '0'),
    }));

    const totalPages = Math.ceil(totalItems / limit) || 1;

    return successResponse('Purchase Orders retrieved successfully', {
      purchase_orders,
      meta: {
        totalItems,
        itemsPerPage: limit,
        totalPages,
        currentPage: page,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    });
  }

  // READ ONE: Detailed lookup via ID reference
  async findOne(
    id: string,
    businessId: string,
    storeId?: string,
  ): Promise<ApiResponse<PurchaseOrder>> {
    const purchase_order = await this.purchaseOrderRepository.findOne({
      where: {
        id,
        business_id: businessId,
        // To allow Company executives to search for purchase orders across all stores, we make the storeId optional in the query.
        ...(storeId && { store_id: storeId }),
      },
      relations: {
        created_by: true,
        approved_by: true,
        items: {
          product: true, // This loads the Product attached to each PurchaseOrderItem
        },
        supplier: true,
      },
    });
    if (!purchase_order) {
      throw new NotFoundException(
        `Purchase Order with ID "${id}" could not be found.`,
      );
    }

    return successResponse(
      'Purchase Order retrieved successfully',
      purchase_order,
    );
  }

  // UPDATE: Basic properties modification
  async update(
    id: string,
    updatePoDto: UpdatePurchaseOrderDto,
    businessId: string,
    storeId?: string,
  ): Promise<ApiResponse<void>> {
    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const manager = queryRunner.manager;
      const { items } = updatePoDto;

      // 1. Fetch and lock the purchase order
      const purchaseOrder = await manager.findOne(PurchaseOrder, {
        where: {
          id,
          business_id: businessId,
          ...(storeId && { store_id: storeId }),
        },
        relations: { items: true },
        lock: { mode: 'pessimistic_write' },
      });

      if (!purchaseOrder) {
        throw new NotFoundException('Purchase order not found.');
      }

      // 2. Only draft purchase orders can be edited
      if (purchaseOrder.status !== PurchaseOrderStatus.DRAFT) {
        throw new BadRequestException(
          'Only draft purchase orders can be edited.',
        );
      }

      // 3. Validate the existing supplier
      const supplier = await manager.findOne(Supplier, {
        where: {
          id: purchaseOrder.supplier_id,
          business_id: businessId,
        },
      });

      if (!supplier) {
        throw new BadRequestException(
          'The supplier assigned to this purchase order is invalid.',
        );
      }

      // 4. Nothing else to update if items were not supplied
      if (items !== undefined) {
        // Reject duplicate products
        const productIds = items.map((item) => item.product_id);

        if (new Set(productIds).size !== productIds.length) {
          throw new BadRequestException(
            'Duplicate products found in purchase order items.',
          );
        }

        // 5. Validate that all products are supplied by this supplier
        const product_sources = await manager.find(ProductSource, {
          where: {
            supplier_id: purchaseOrder.supplier_id,
            product_id: In(productIds),
          },
        });

        // get unique sources
        const source_map = new Map(
          product_sources.map((source) => [
            source.product_id,
            Number(source.cost_price),
          ]),
        );

        const invalidProducts = productIds.filter(
          (productId) => !source_map.has(productId),
        );

        if (invalidProducts.length > 0) {
          throw new BadRequestException(
            `The assigned supplier does not supply these products: ${invalidProducts.join(', ')}`,
          );
        }

        // 6. Match incoming items against existing items
        const existing_items = new Map(
          purchaseOrder.items.map((item) => [item.product_id, item]),
        );

        const updated_items: PurchaseOrderItem[] = items.map((item) => {
          const existing_item = existing_items.get(item.product_id);

          const supplier_cost = source_map.get(item.product_id);

          // Preserve the price snapshot for existing items.
          // Use the supplier's current price for newly added items.
          const unit_cost = existing_item
            ? Number(existing_item.estimated_unit_cost)
            : Number(supplier_cost);

          const total_cost = Number(
            (item.quantity_requested * unit_cost).toFixed(2),
          );

          if (existing_item) {
            existing_item.quantity_requested = item.quantity_requested;
            existing_item.estimated_unit_cost = unit_cost.toString();
            existing_item.total_cost = total_cost.toString();

            return existing_item;
          }

          const newItem = manager.create(PurchaseOrderItem, {
            purchase_order_id: purchaseOrder.id,
            product_id: item.product_id,
            quantity_requested: item.quantity_requested,
            quantity_received: 0,
            estimated_unit_cost: unit_cost.toString(),
            total_cost: total_cost.toString(),
          });

          return newItem;
        });

        // 7. Remove items no longer present in the updated list
        const incomingProductIds = new Set(productIds);

        const removedItemIds = purchaseOrder.items
          .filter((item) => !incomingProductIds.has(item.product_id))
          .map((item) => item.id);

        if (removedItemIds.length > 0) {
          await manager.delete(PurchaseOrderItem, {
            id: In(removedItemIds),
          });
        }

        // 8. Save updated and newly added items
        await manager.save(PurchaseOrderItem, updated_items);

        // 9. Recalculate the purchase order total
        purchaseOrder.total_estimated_cost = Number(
          updated_items
            .reduce((sum, item) => sum + Number(item.total_cost), 0)
            .toFixed(2),
        ).toString();

        await manager.save(PurchaseOrder, purchaseOrder);
      }

      await queryRunner.commitTransaction();

      return successResponse('Purchase order updated successfully.');
    } catch (error) {
      await queryRunner.rollbackTransaction();

      if (error instanceof HttpException) throw error;

      throw new InternalServerErrorException(
        'Unable to update purchase order.',
      );
    } finally {
      await queryRunner.release();
    }
  }

  async receive(
    po_id: string,
    dto: ReceivePurchaseOrderDto,
    businessId: string,
    receivedById: string,
    storeId?: string,
  ): Promise<ApiResponse<void>> {
    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const manager = queryRunner.manager;

      const purchaseOrder = await manager.findOne(PurchaseOrder, {
        where: {
          id: po_id,
          business_id: businessId,
          ...(storeId && { store_id: storeId }),
        },
        relations: { items: true },
        lock: { mode: 'pessimistic_write' },
      });

      if (!purchaseOrder) {
        throw new NotFoundException('Purchase order not found.');
      }

      if (purchaseOrder.status !== PurchaseOrderStatus.SENT_TO_SUPPLIER) {
        throw new BadRequestException(
          `Cannot receive a purchase order with status "${purchaseOrder.status}".`,
        );
      }

      if (!purchaseOrder.items?.length) {
        throw new BadRequestException('Purchase order has no items.');
      }

      if (!dto.items?.length) {
        throw new BadRequestException('Received items are required.');
      }

      const receiver = await manager.findOne(User, {
        where: { id: receivedById, business_id: businessId },
      });

      if (!receiver) {
        throw new NotFoundException('Authorized receiving user not found.');
      }

      if (dto.items.length !== purchaseOrder.items.length) {
        throw new BadRequestException(
          'All purchase order items must be included in the receipt.',
        );
      }

      const purchaseOrderItems = new Map(
        purchaseOrder.items.map((item) => [item.id, item]),
      );

      const submittedItemIds = new Set<string>();

      for (const receiptItem of dto.items) {
        if (submittedItemIds.has(receiptItem.item_id)) {
          throw new BadRequestException(
            `Duplicate receipt item "${receiptItem.item_id}".`,
          );
        }

        submittedItemIds.add(receiptItem.item_id);

        const item = purchaseOrderItems.get(receiptItem.item_id);

        if (!item) {
          throw new BadRequestException(
            `Item "${receiptItem.item_id}" does not belong to this purchase order.`,
          );
        }

        const quantity = receiptItem.quantity_received;
        const requested = Number(item.quantity_requested);

        if (!Number.isSafeInteger(quantity) || quantity !== requested) {
          throw new BadRequestException(
            `Product "${item.product.name}" must be received in full. Expected ${requested}.`,
          );
        }

        if (Number(item.quantity_received ?? 0) > 0) {
          throw new BadRequestException(
            `Product "${item.product.name}" has already been received.`,
          );
        }

        // Validate stored monetary values.
        // Both values are already represented in minor units.
        if (
          typeof item.estimated_unit_cost !== 'string' ||
          !/^\d+$/.test(item.estimated_unit_cost)
        ) {
          throw new BadRequestException(
            `Invalid estimated cost for product "${item.product.name}".`,
          );
        }

        // Lock the product to serialize stock receipts for this product.
        const product = await manager.findOne(Product, {
          where: {
            id: item.product_id,
            business_id: businessId,
          },
          lock: { mode: 'pessimistic_write' },
        });

        if (!product) {
          throw new NotFoundException(
            `Product "${item.product.name}" not found.`,
          );
        }

        if (
          typeof product.selling_price !== 'string' ||
          !/^\d+$/.test(product.selling_price)
        ) {
          throw new BadRequestException(
            `Invalid selling price for product "${product.name}".`,
          );
        }

        // Find and lock the stock record for this product and destination store.
        let stock = await manager.findOne(Stock, {
          where: {
            product_id: item.product_id,
            business_id: businessId,
            store_id: purchaseOrder.store_id,
          },
          lock: { mode: 'pessimistic_write' },
        });

        const quantityBefore = stock ? Number(stock.current_quantity) : 0;

        if (!Number.isSafeInteger(quantityBefore) || quantityBefore < 0) {
          throw new BadRequestException(
            `Invalid existing stock quantity for product "${product.name}".`,
          );
        }

        const quantityAfter = quantityBefore + quantity;

        if (!Number.isSafeInteger(quantityAfter)) {
          throw new BadRequestException(
            `Stock quantity exceeds the supported limit for product "${product.name}".`,
          );
        }

        const incomingUnitCost = BigInt(item.estimated_unit_cost);

        let existingAverageCost = 0n;

        if (stock) {
          if (
            typeof stock.average_unit_cost !== 'string' ||
            !/^\d+$/.test(stock.average_unit_cost)
          ) {
            throw new BadRequestException(
              `Invalid average cost for product "${product.name}".`,
            );
          }

          existingAverageCost = BigInt(stock.average_unit_cost);

          // Existing stock with quantity but no valuation must be reconciled.
          // Otherwise this receipt would silently understate inventory value.
          if (quantityBefore > 0 && existingAverageCost === 0n) {
            throw new BadRequestException(
              `Stock valuation for "${product.name}" requires reconciliation before receiving more stock.`,
            );
          }
        }

        // Weighted average cost:
        // (existing quantity × existing average cost
        //  + received quantity × received unit cost) / new quantity.
        const existingInventoryValue =
          BigInt(quantityBefore) * existingAverageCost;
        const incomingInventoryValue = BigInt(quantity) * incomingUnitCost;
        const totalQuantity = BigInt(quantityAfter);

        // Round to the nearest minor currency unit (half up).
        const newAverageCost =
          (existingInventoryValue +
            incomingInventoryValue +
            totalQuantity / 2n) /
          totalQuantity;

        if (!stock) {
          stock = manager.create(Stock, {
            product_id: item.product_id,
            business_id: businessId,
            store_id: purchaseOrder.store_id,
            current_quantity: quantityAfter,
            average_unit_cost: newAverageCost.toString(),
          });
        } else {
          stock.current_quantity = quantityAfter;
          stock.average_unit_cost = newAverageCost.toString();
        }

        const savedStock = await manager.save(Stock, stock);

        // Keep the receipt's unit cost on the movement as a historical
        // snapshot; Stock.average_unit_cost stores the current weighted average.
        const movement = manager.create(StockMovement, {
          stock_id: savedStock.id,
          business_id: businessId,
          created_by_id: receiver.id,
          type: StockMovementType.RECEIPT,
          direction: StockMovementDirection.IN,
          quantity,
          quantity_before: quantityBefore,
          quantity_after: quantityAfter,
          unit_cost_price: incomingUnitCost.toString(),
          unit_selling_price: product.selling_price,
        });

        await manager.save(StockMovement, movement);

        item.quantity_received = quantity;
        await manager.save(PurchaseOrderItem, item);
      }

      purchaseOrder.status = PurchaseOrderStatus.RECEIVED;

      await manager.save(PurchaseOrder, purchaseOrder);

      await queryRunner.commitTransaction();

      return successResponse('Purchase order received successfully.');
    } catch (error) {
      await queryRunner.rollbackTransaction();

      if (error instanceof HttpException) {
        throw error;
      }

      throw new InternalServerErrorException(
        'Unable to receive purchase order.',
      );
    } finally {
      await queryRunner.release();
    }
  }

  // DELETE: Remove drafts safely
  async remove_draft(
    id: string,
    businessId: string,
  ): Promise<ApiResponse<null>> {
    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const manager = queryRunner.manager;

      const purchaseOrder = await manager.findOne(PurchaseOrder, {
        where: {
          id,
          business_id: businessId,
        },
        lock: { mode: 'pessimistic_write' },
      });

      if (!purchaseOrder) {
        throw new NotFoundException(
          `Purchase order with ID "${id}" could not be found.`,
        );
      }

      if (purchaseOrder.status !== PurchaseOrderStatus.DRAFT) {
        throw new BadRequestException(
          'Only draft purchase orders can be deleted.',
        );
      }

      await manager.softRemove(PurchaseOrder, purchaseOrder);

      await queryRunner.commitTransaction();

      return successResponse(
        'Draft purchase order deleted successfully.',
        null,
      );
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  // private async createOrUpdateDraftForSupplier(
  //   supplierId: string,
  //   productsToReplenish: Product[],
  //   creatorId: string,
  //   businessId: string,
  //   storeId: string,
  // ) {
  //   // Check if an open DRAFT Purchase Order already exists for this supplier
  //   const existingDraft = await this.purchaseOrderRepository.findOne({
  //     where: {
  //       supplier_id: supplierId, // Switched from supplier_name to secure relation ID
  //       status: PurchaseOrderStatus.DRAFT,
  //       ...(businessId && { business_id: businessId }),
  //       ...(storeId && { store_id: storeId }),
  //     },
  //     relations: { items: true },
  //   });

  //   if (!existingDraft) {
  //     // Create a fresh draft Purchase Order
  //     const newDraft = new CreatePurchaseOrderDto();
  //     newDraft.supplier_id = supplierId;

  //     newDraft.items = productsToReplenish.map((product) => {
  //       const replenishmentQty = Math.max(product.default_reorder_point * 2, 10);
  //       return {
  //         product_id: product.id,
  //         quantity: replenishmentQty,
  //         unit_price: product.cost_price,
  //       };
  //     });

  //     await this.create(newDraft, creatorId, businessId, storeId);
  //   } else {
  //     // Merge deficient items into the existing open draft if they aren't already listed
  //     const existingProductIds = new Set(
  //       existingDraft.items.map((item) => item.product_id),
  //     );

  //     const newItemsToAdd = productsToReplenish
  //       .filter((product) => !existingProductIds.has(product.id))
  //       .map((product) => {
  //         const replenishmentQty = Math.max(product.default_reorder_point * 2, 10);
  //         return {
  //           product_id: product.id,
  //           product_name: product.name,
  //           quantity: replenishmentQty,
  //           unit_price: product.cost_price,
  //           purchaseOrder: existingDraft,
  //         };
  //       });

  //     if (newItemsToAdd.length > 0) {
  //       await this.purchaseOrderRepository.manager.save(newItemsToAdd);
  //     }
  //   }
  // }

  async getPurchaseOrderPipeline(
    user: AuthenticatedUser,
  ): Promise<DashboardCard[]> {
    const result: Record<string, any> | undefined =
      await this.purchaseOrderRepository
        .createQueryBuilder('purchase_order')
        .select(
          'SUM(CASE WHEN purchase_order.status = :pending THEN 1 ELSE 0 END)',
          'pending_approval',
        )
        .addSelect(
          'SUM(CASE WHEN purchase_order.status = :approved THEN 1 ELSE 0 END)',
          'approved',
        )
        .addSelect(
          'SUM(CASE WHEN purchase_order.status = :sent THEN 1 ELSE 0 END)',
          'sent_to_supplier',
        )
        .addSelect(
          'SUM(CASE WHEN purchase_order.status = :received THEN 1 ELSE 0 END)',
          'received',
        )
        .addSelect(
          'COALESCE(SUM(purchase_order.total_estimated_cost), 0)',
          'total_estimated_cost',
        )
        .where('business_id = :business_id', {
          business_id: user.businessId,
        })
        .setParameters({
          pending: PurchaseOrderStatus.PENDING_APPROVAL,
          approved: PurchaseOrderStatus.APPROVED,
          sent: PurchaseOrderStatus.SENT_TO_SUPPLIER,
          received: PurchaseOrderStatus.RECEIVED,
        })
        .getRawOne<{
          pending_approval: string;
          approved: string;
          sent_to_supplier: string;
          received: string;
          total_estimated_cost: string;
        }>();

    return [
      {
        id: 'pending_approval',
        title: 'Pending Approval',
        value: Number(result?.pendingApproval),
        severity: 'warning',
      },
      {
        id: 'approved',
        title: 'Approved Orders',
        value: Number(result?.approved),
        severity: 'success',
      },
      {
        id: 'sent',
        title: 'Sent to Supplier',
        value: Number(result?.sentToSupplier),
      },
      {
        id: 'received',
        title: 'Received',
        value: Number(result?.received),
        severity: 'success',
      },
      {
        id: 'estimated_cost',
        title: 'Estimated Procurement Cost',
        value: Number(result?.totalEstimatedCost),
      },
    ];
  }

  async submitForApproval(
    id: string,
    businessId: string,
    submittedById: string,
  ): Promise<ApiResponse<void>> {
    await this.transitionPurchaseOrder(
      id,
      businessId,
      submittedById,
      PurchaseOrderStatus.DRAFT,
      PurchaseOrderStatus.PENDING_APPROVAL,
    );

    return successResponse('Purchase Order submitted for approval');
  }

  async approve(
    id: string,
    businessId: string,
    approvedById: string,
  ): Promise<ApiResponse<void>> {
    await this.transitionPurchaseOrder(
      id,
      businessId,
      approvedById,
      PurchaseOrderStatus.PENDING_APPROVAL,
      PurchaseOrderStatus.APPROVED,
      { approved_by_id: approvedById },
    );

    return successResponse('Purchase Order approved');
  }

  async markAsSentToSupplier(
    id: string,
    businessId: string,
    sentById: string,
  ): Promise<ApiResponse<void>> {
    await this.transitionPurchaseOrder(
      id,
      businessId,
      sentById,
      PurchaseOrderStatus.APPROVED,
      PurchaseOrderStatus.SENT_TO_SUPPLIER,
    );

    return successResponse('Purchase Order sent to supplier');
  }

  async reject(
    id: string,
    businessId: string,
    rejectedById: string,
    reason: string,
  ): Promise<ApiResponse<void>> {
    if (!reason?.trim()) {
      throw new BadRequestException('Rejection reason is required');
    }

    // return this.transitionPurchaseOrder({
    //   id,
    //   businessId,
    //   actorId: rejectedById,
    //   expectedStatus: PurchaseOrderStatus.PENDING_APPROVAL,
    //   nextStatus: PurchaseOrderStatus.DRAFT,
    //   extraFields: {
    //     rejection_reason: reason.trim(),
    //   },
    // });
    await this.transitionPurchaseOrder(
      id,
      businessId,
      rejectedById,
      PurchaseOrderStatus.PENDING_APPROVAL,
      PurchaseOrderStatus.DRAFT,
      //   {
      //   rejection_reason: reason.trim(),
      // }
    );

    return successResponse('Purchase Order rejected by Admin');
  }

  async cancel(
    id: string,
    businessId: string,
    cancelledById: string,
    reason: string,
    supplier_cancellation_confirmed = false,
  ): Promise<ApiResponse<void>> {
    if (!reason?.trim()) {
      throw new BadRequestException('Cancellation reason is required');
    }

    const purchaseOrder = await this.findOne(id, businessId);

    const allowedStatuses = [
      PurchaseOrderStatus.DRAFT,
      PurchaseOrderStatus.PENDING_APPROVAL,
      PurchaseOrderStatus.APPROVED,
    ];

    if (purchaseOrder.data?.status === PurchaseOrderStatus.SENT_TO_SUPPLIER) {
      if (!supplier_cancellation_confirmed) {
        throw new BadRequestException(
          'Supplier cancellation must be confirmed first',
        );
      }
    } else if (
      !allowedStatuses.includes(
        purchaseOrder.data?.status as PurchaseOrderStatus,
      )
    ) {
      throw new BadRequestException('This purchase order cannot be cancelled');
    }

    await this.transitionPurchaseOrder(
      id,
      businessId,
      cancelledById,
      purchaseOrder.data?.status as PurchaseOrderStatus,
      PurchaseOrderStatus.CANCELLED,
      // extraFields: {
      //   cancellation_reason: reason.trim(),
      // },
    );

    return successResponse('Purchase Order cancelled');
  }

  private async transitionPurchaseOrder(
    id: string,
    businessId: string,
    actorId: string,
    expectedStatus: PurchaseOrderStatus,
    nextStatus: PurchaseOrderStatus,
    extraFields: Partial<PurchaseOrder> = {},
  ): Promise<ApiResponse<PurchaseOrder>> {
    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const manager = queryRunner.manager;

      const purchaseOrder = await manager.findOne(PurchaseOrder, {
        where: {
          id,
          business_id: businessId,
        },
        // lock: { mode: 'pessimistic_write' },
      });

      if (!purchaseOrder) {
        throw new NotFoundException('Purchase order not found.');
      }

      if (purchaseOrder.status !== expectedStatus) {
        throw new BadRequestException(
          `This action requires a purchase order with status "${expectedStatus}". Current status: "${purchaseOrder.status}".`,
        );
      }

      const actor = await manager.findOne(User, {
        where: {
          id: actorId,
          business_id: businessId,
        },
      });

      if (!actor) {
        throw new NotFoundException('Authorized user not found.');
      }

      // A PO must have a valid supplier before it can be sent.
      if (nextStatus === PurchaseOrderStatus.SENT_TO_SUPPLIER) {
        const supplier = await manager.findOne(Supplier, {
          where: {
            id: purchaseOrder.supplier_id,
            business_id: businessId,
          },
        });

        if (!supplier) {
          throw new BadRequestException(
            'The purchase order supplier is invalid.',
          );
        }
      }

      Object.assign(purchaseOrder, extraFields, {
        status: nextStatus,
      });

      await manager.save(PurchaseOrder, purchaseOrder);

      const updatedPurchaseOrder = await manager.findOne(PurchaseOrder, {
        where: { id: purchaseOrder.id },
        relations: { items: true, supplier: true, store: true },
      });

      await queryRunner.commitTransaction();

      return successResponse(
        `Purchase order moved to ${nextStatus} successfully.`,
        updatedPurchaseOrder!,
      );
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async getProductPurchaseHistory(
    productId: string,
    businessId: string,
    paginationQuery: PurchaseOrderPaginationQueryDto,
    storeId?: string,
  ): getProductPurchaseHistoryResponse {
    const {
      page = 1,
      limit = 10,
      order = 'DESC',
      sortBy = 'created_at',
    } = paginationQuery;

    const sortColumn = PurchaseOrderSortFields[sortBy] || 'created_at';
    const sortOrder = order?.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    const orderDirection = sortOrder?.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    // Verify that the product belongs to this business.
    const product = await this.dataSource.getRepository(Product).findOne({
      where: {
        id: productId,
        business_id: businessId,
      },
      select: {
        id: true,
      },
    });

    if (!product) {
      throw new NotFoundException('Product not found.');
    }

    const queryBuilder = this.purchaseOrderRepository
      .createQueryBuilder('purchase_order')
      .innerJoin('purchase_order.items', 'item')
      .leftJoin('purchase_order.supplier', 'supplier')
      .leftJoin('purchase_order.store', 'store')
      .select([
        'purchase_order.id AS purchase_order_id',
        'purchase_order.po_number AS po_number',
        'purchase_order.status AS status',
        'purchase_order.created_at AS purchased_at',
        'supplier.name AS supplier_name',
        'store.name AS store_name',
        'item.quantity_requested AS quantity_requested',
        'item.quantity_received AS quantity_received',
        'item.estimated_unit_cost AS unit_cost',
        'item.total_cost AS total_cost',
      ])
      .where('purchase_order.business_id = :businessId', {
        businessId,
      })
      .andWhere('item.product_id = :productId', {
        productId,
      });

    if (storeId) {
      queryBuilder.andWhere('purchase_order.store_id = :storeId', {
        storeId,
      });
    }

    const [rows, totalItems] = await Promise.all([
      queryBuilder
        .clone()
        .orderBy(sortColumn, orderDirection)
        .addOrderBy('purchase_order.id', 'DESC')
        .limit(limit)
        .offset((page - 1) * limit)
        .getRawMany(),

      queryBuilder.clone().getCount(),
    ]);

    const history = rows.map((row: IProductPurchaseHistory) => ({
      ...row,
      quantity_requested: Number(row.quantity_requested),
      quantity_received: Number(row.quantity_received),
      unit_cost: Number(row.unit_cost),
      total_cost: Number(row.total_cost),
    }));

    const totalPages = Math.ceil(totalItems / limit) || 1;

    return successResponse('Product purchase history retrieved successfully.', {
      history,
      meta: {
        totalItems,
        itemsPerPage: limit,
        totalPages,
        currentPage: page,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    });
  }

  // async getSupplierProducts(
  //   supplierId: string,
  //   query: BasePaginationQueryDto,
  // ): Promise<ApiResponse<any>> {
  //   await this.supplierService.getSupplierOrThrow(supplierId);

  //   const { page, limit, skip } = getPaginationOptions(query);

  //   const qb = this.productRepository
  //     .createQueryBuilder('product')
  //     .innerJoin('product.source', 'source')
  //     .where('source.supplier_id = :supplierId', {
  //       supplierId,
  //     });

  //   qb.skip(skip).take(limit);

  //   const [products, total] = await qb.getManyAndCount();

  //   return successResponse('Supplier products retrieved successfully', {
  //     products,
  //     pagination: {
  //       page,
  //       limit,
  //       total,
  //       totalPages: Math.ceil(total / limit),
  //     },
  //   });
  // }

  // CRON Task: Automatically create a new draft purchase order for each supplier if none exists based on stock replenishment needs
  // @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  // async runAutoReplenishment(creatorId: string) {
  //   // Get all products that are below their reorder threshold
  //   const lowStockProducts: Product[] = await this.productRepository
  //     .createQueryBuilder('product')
  //     .where('product.stock_quantity <= product.default_reorder_point')
  //     .getMany();

  //   if (lowStockProducts?.length === 0) {
  //     return; // All shelves optimally stocked!
  //   }

  //   // Get the IDs of these low-stock products to find their active suppliers
  //   const productIds: string[] = lowStockProducts.map((p) => p.id);

  //   const activeSuppliers = await this.productSourceRepository.find({
  //     where: {
  //       product_id: In(productIds),
  //     },
  //     relations: {
  //       supplier: true,
  //       product: true,
  //     },
  //   });

  //   const replenishmentMap = new Map<
  //     string,
  //     { supplierName: string; products: Product[] }
  //   >();

  //   for (const source of activeSuppliers) {
  //     if (!source.supplier || !source.product) continue;

  //     const supplierId: string = source['supplier']['id'];
  //     const supplierName: string = source['supplier']['name'];

  //     if (!replenishmentMap.has(`${supplierId}`)) {
  //       replenishmentMap.set(`${supplierId}`, { supplierName, products: [] });
  //     }

  //     replenishmentMap.get(`${supplierId}`)!.products.push(source.product);
  //   }

  //   for (const [supplierId, info] of replenishmentMap.entries()) {
  //     await this.createOrUpdateDraftForSupplier(
  //       supplierId,
  //       info.products,
  //       creatorId,
  //     );
  //   }
  // }

  private isDuplicateKeyError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
      return false;
    }

    const err = error as {
      code?: string;
      errno?: number;
      driverError?: {
        code?: string;
        errno?: number;
      };
    };

    return (
      err.code === 'ER_DUP_ENTRY' ||
      err.errno === 1062 ||
      err.driverError?.code === 'ER_DUP_ENTRY' ||
      err.driverError?.errno === 1062
    );
  }

  private generatePayloadHash(
    creatorId: string,
    storeId: string,
    payload: object | null,
  ): string {
    const normalize = (value: unknown): unknown => {
      if (Array.isArray(value)) {
        return value.map(normalize);
      }

      if (value !== null && typeof value === 'object') {
        return Object.keys(value as Record<string, unknown>)
          .sort()
          .reduce(
            (result, key) => {
              result[key] = normalize((value as Record<string, unknown>)[key]);
              return result;
            },
            {} as Record<string, unknown>,
          );
      }

      return value;
    };

    return createHash('sha256')
      .update(JSON.stringify(normalize({ creatorId, storeId, payload })))
      .digest('hex');
  }
}
