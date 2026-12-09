export type Role = "ADMIN" | "SHOPKEEPER";
export type User = { id: number; name: string; email: string; role: Role };
export type PaymentMethod = "CASH" | "CARD" | "DIGITAL";
export type StockAction = "PURCHASE_ADD" | "SALE_DEDUCT" | "DAMAGE_ADJUSTMENT" | "RETURN";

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
};

export type AdminProduct = PublicProduct & {
  isActive: boolean;
  costPrice: number;
  unitProfit: number;
  marginPercent: number;
  inventoryValue: number;
  updatedAt: string;
};

export type SaleItem = {
  id: number;
  productId: number;
  sku: string;
  name: string;
  unit: string;
  quantitySold: number;
  unitSellingPrice: number;
  lineTotal: number;
  unitCostPrice?: number;
  lineProfit?: number;
};

export type Sale = {
  id: number;
  invoiceNumber: string;
  createdAt: string;
  paymentMethod: PaymentMethod;
  cashier: string;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalSellingAmount: number;
  amountTendered: number | null;
  changeDue: number | null;
  items: SaleItem[];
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
  note: string | null;
  timestamp: string;
};

export type ManagedUser = User & { isActive: boolean; createdAt: string };
