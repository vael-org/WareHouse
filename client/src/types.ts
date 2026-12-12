export type Role = "ADMIN" | "SHOPKEEPER";
export type User = { id: number; name: string; email: string; role: Role };
export type PaymentMethod = "CASH" | "CARD" | "DIGITAL";
export type StockAction =
  | "PURCHASE_ADD" | "SALE_DEDUCT" | "DAMAGE_ADJUSTMENT" | "RETURN" | "COUNT_ADJUSTMENT" | "REFUND_RESTOCK" | "VOID_RESTOCK";

/** What every role sees (no cost data - the API never sends it to shopkeepers). */
export type PublicProduct = {
  id: number;
  sku: string;
  name: string;
  category: string;
  description: string | null;
  unit: string;
  stockQuantity: number;
  lowStockThreshold: number;
  sellingPrice: number;
  imageUrl: string | null;
};

export type AdminProduct = PublicProduct & {
  isActive: boolean;
  costPrice: number;
  unitProfit: number;
  marginPercent: number;
  inventoryValue: number;
  purchaseUnit: string | null;
  unitsPerPurchaseUnit: number;
  supplierId: number | null;
  supplier: { id: number; name: string } | null;
  onOrder: number;
  updatedAt: string;
};

export type SaleItem = {
  id: number;
  productId: number;
  sku: string;
  name: string;
  unit: string;
  quantitySold: number;
  quantityRefunded: number;
  unitSellingPrice: number;
  lineTotal: number;
  unitCostPrice?: number;
  lineProfit?: number;
};

export type Refund = {
  id: number;
  refundNumber: string;
  createdAt: string;
  processedBy: string;
  reason: string;
  paymentMethod: PaymentMethod;
  netAmount: number;
  taxAmount: number;
  totalAmount: number;
  costAmount?: number;
  profitAmount?: number;
  items: { saleItemId: number; quantity: number; restocked: boolean }[];
};

export type Sale = {
  id: number;
  invoiceNumber: string;
  createdAt: string;
  status: "COMPLETED" | "VOIDED";
  paymentMethod: PaymentMethod;
  cashier: string;
  shopkeeperId: number;
  shiftId: number | null;
  customer: { id: number; name: string; phone: string | null } | null;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalSellingAmount: number;
  amountTendered: number | null;
  changeDue: number | null;
  voidedAt: string | null;
  voidedBy: string | null;
  voidReason: string | null;
  refundedAmount: number;
  items: SaleItem[];
  refunds: Refund[];
  totalCostAmount?: number;
  totalProfit?: number;
};

export type StockLog = {
  id: number;
  productId: number;
  product?: { name: string; sku: string };
  actionType: StockAction;
  quantityChanged: number;
  stockAfter: number;
  costPriceAtTime: number;
  performedBy: string;
  invoiceNumber: string | null;
  refundNumber: string | null;
  poNumber: string | null;
  note: string | null;
  timestamp: string;
};

export type PriceLog = {
  id: number;
  productId: number;
  product?: { name: string; sku: string };
  field: "COST" | "SELLING";
  oldValue: number;
  newValue: number;
  source: "PRODUCT_EDIT" | "RESTOCK" | "PO_RECEIPT" | "STOCK_RETURN" | "IMPORT";
  note: string | null;
  changedBy: string;
  timestamp: string;
};

export type ManagedUser = User & { isActive: boolean; createdAt: string };

export type Supplier = {
  id: number;
  name: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  leadTimeDays: number;
  notes: string | null;
  isActive: boolean;
  productCount?: number;
  openOrders?: number;
};

export type POStatus = "DRAFT" | "ORDERED" | "PARTIALLY_RECEIVED" | "CLOSED" | "CANCELLED";
export type PurchaseOrder = {
  id: number;
  poNumber: string;
  status: POStatus;
  supplier: { id: number; name: string; leadTimeDays: number };
  expectedDate: string | null;
  notes: string | null;
  createdBy: string;
  createdAt: string;
  orderedAt: string | null;
  closedAt: string | null;
  totalCost: number;
  receivedCost: number;
  lines: {
    id: number;
    productId: number;
    product: { id: number; sku: string; name: string; unit: string; purchaseUnit: string | null; unitsPerPurchaseUnit: number; stockQuantity: number };
    quantityOrdered: number;
    quantityReceived: number;
    quantityOutstanding: number;
    unitCost: number;
    lineTotal: number;
  }[];
};

export type Customer = {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  visits?: number;
  totalSpent?: number;
  lastVisit?: string | null;
};

export type ShiftSummary = {
  id: number;
  user: { id: number; name: string };
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
  openingFloat: number;
  salesCount: number;
  grossTakings: number;
  discounts: number;
  taxCollected: number;
  byPaymentMethod: { method: PaymentMethod; count: number; amount: number }[];
  voidedCount: number;
  voidedAmount: number;
  cashRefunds: number;
  refundsCount: number;
  expectedCash: number;
  countedCash: number | null;
  cashDifference: number | null;
  closingNote: string | null;
};

export type StockCount = {
  id: number;
  category: string | null;
  note: string | null;
  createdAt: string;
  performedBy: string;
  linesCounted: number;
  linesChanged: number;
  netUnits: number;
  valueChange: number;
  lines: { productId: number; sku: string; name: string; unit: string; expectedQuantity: number; countedQuantity: number; difference: number }[];
};
