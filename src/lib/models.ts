import type { Timestamp } from 'firebase/firestore';

/**
 * Shared enums and data models matching docs/rules.md §1.4 & §2.3.
 * Use these enums everywhere — do not duplicate status/role strings.
 */

export enum UserRole {
  CUSTOMER = 'customer',
  STAFF = 'staff',
  OWNER = 'owner',
  ADMIN = 'admin',
}

export enum RestaurantStatus {
  SETUP = 'setup',
  ACTIVE = 'active',
  DEACTIVATED = 'deactivated',
}

export enum OrderType {
  DELIVERY = 'delivery',
  TAKEAWAY = 'takeaway',
}

export enum OrderStatus {
  PENDING = 'pending',
  ACCEPTED = 'accepted',
  READY = 'ready',
  OUT_FOR_DELIVERY = 'out_for_delivery',
  COMPLETED = 'completed',
  REJECTED = 'rejected',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
}

export enum PaymentStatus {
  DUE = 'due',
  COLLECTED = 'collected',
  NOT_COLLECTED = 'not_collected',
}

export type WeekdayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export interface DailyHours {
  closed: boolean;
  open: string; // 24-hour "HH:MM" in IST (Asia/Kolkata)
  close: string; // 24-hour "HH:MM" in IST; may be <= open for past-midnight ranges
}

export type OpeningHoursMap = Record<WeekdayKey, DailyHours>;

export interface RestaurantLocation {
  lat: number;
  lng: number;
}

export interface RestaurantBranding {
  tagline?: string;
  accentColor?: string;
  logoUrl?: string;
  bannerUrl?: string;
}

/** Collection: restaurants/{restaurantId} */
export interface RestaurantDoc {
  id: string;
  name: string;
  slug: string;
  phone: string;
  fssaiNumber: string;
  branding: RestaurantBranding;
  location: RestaurantLocation;
  deliveryRadiusKm: number;
  deliveryFee: number;
  supportsDelivery: boolean;
  supportsTakeaway: boolean;
  openingHours: OpeningHoursMap;
  isOpen: boolean;
  status: RestaurantStatus;
  deviceLastSeenAt: Timestamp | null;
}

/** Subcollection: restaurants/{restaurantId}/categories/{categoryId} */
export interface CategoryDoc {
  id: string;
  name: string;
  order: number;
  hidden: boolean;
  updatedAt?: Timestamp;
  updatedBy?: string;
}

export interface MenuItemSize {
  label: string;
  price: number;
}

export interface MenuItemAddon {
  label: string;
  price: number;
}

/** Subcollection: restaurants/{restaurantId}/menuItems/{itemId} */
export interface MenuItemDoc {
  id: string;
  name: string;
  categoryId: string;
  description: string;
  ingredients: string;
  price: number;
  imageUrl?: string;
  sizes: MenuItemSize[];
  addons: MenuItemAddon[];
  calories?: number | null;
  visible: boolean;
  soldOut: boolean;
  deleted?: boolean;
  updatedAt?: Timestamp;
  updatedBy?: string;
}

/** Embedded denormalized order item snapshot (docs/rules.md §2.3) */
export interface OrderItemSnapshot {
  itemId: string;
  name: string;
  sizeLabel: string | null;
  addons: MenuItemAddon[];
  unitPrice: number;
  quantity: number;
  note: string;
  lineTotal: number;
}

export interface OrderStatusHistoryEntry {
  from: OrderStatus | null;
  to: OrderStatus;
  updatedBy: string;
  updatedAt: Timestamp;
  reason?: string;
}

export interface DeliveryAddress {
  label?: string;
  flatOrHouse: string;
  street: string;
  landmark?: string;
  lat: number;
  lng: number;
}

/** Subcollection: restaurants/{restaurantId}/orders/{orderId} */
export interface OrderDoc {
  id: string;
  requestId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  type: OrderType;
  address: DeliveryAddress | null;
  items: OrderItemSnapshot[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  originalItems?: OrderItemSnapshot[];
  originalSubtotal?: number;
  originalTotal?: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  expiresAt: Timestamp;
  extendedOnce: boolean;
  statusHistory: OrderStatusHistoryEntry[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
  updatedBy: string;
}

/** Subcollection: restaurants/{restaurantId}/customers/{uid} */
export interface TenantCustomerDoc {
  uid: string;
  name?: string;
  phone?: string;
  savedAddresses: DeliveryAddress[];
  lastOrderId?: string | null;
}

/** Collection: users/{uid} */
export interface UserProfileDoc {
  uid: string;
  name?: string;
  phone?: string;
  email?: string;
  active: boolean;
}

export interface PublicMenuPayload {
  restaurant: RestaurantDoc;
  categories: CategoryDoc[];
  items: MenuItemDoc[];
}

export const COLLECTION_PATHS = {
  restaurants: 'restaurants',
  categories: (restaurantId: string) => `restaurants/${restaurantId}/categories`,
  menuItems: (restaurantId: string) => `restaurants/${restaurantId}/menuItems`,
  orders: (restaurantId: string) => `restaurants/${restaurantId}/orders`,
  customers: (restaurantId: string) => `restaurants/${restaurantId}/customers`,
  users: 'users',
} as const;
