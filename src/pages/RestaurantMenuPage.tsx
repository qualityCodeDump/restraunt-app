import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  UtensilsCrossed,
  WifiOff,
  X,
} from 'lucide-react';
import { MenuItemEditorModal } from '../components/MenuItemEditorModal';
import { useAuth } from '../hooks/useAuth';
import {
  createCategory,
  createMenuItem,
  getRestaurantMenuForManagement,
  reorderCategories,
  restoreMenuItem,
  softDeleteMenuItem,
  toggleMenuItemSoldOut,
  updateCategory,
  updateMenuItem,
} from '../lib/firestore';
import { formatIstTimestamp } from '../lib/hours';
import {
  MAX_CATEGORY_NAME_LENGTH,
  buildMenuDocId,
  computeCategorySwapUpdates,
  formatMenuItemPriceLabel,
  validateCategoryInput,
  type NormalizedMenuItemWrite,
} from '../lib/menuManagement';
import { UserRole, type CategoryDoc, type MenuItemDoc } from '../lib/models';
import { getRoleLabel } from '../lib/roles';

function ItemThumbnail({ imageUrl, name }: { imageUrl?: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (!imageUrl || failed) {
    return (
      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-menu-border bg-menu-panel text-menu-subtle">
        <UtensilsCrossed className="h-5 w-5" aria-hidden="true" />
      </div>
    );
  }
  return (
    <img
      src={imageUrl}
      alt={name}
      onError={() => setFailed(true)}
      className="h-14 w-14 shrink-0 rounded-2xl border border-menu-border object-cover"
    />
  );
}

export function RestaurantMenuPage() {
  const { user, claims } = useAuth();
  const restaurantId = claims.restaurantId ?? '';
  const isOwner = claims.role === UserRole.OWNER;
  const actorUid = user?.uid ?? '';

  const [categories, setCategories] = useState<CategoryDoc[]>([]);
  const [items, setItems] = useState<MenuItemDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [isOnline, setIsOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );

  // Filters & UI state
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('all');
  const [showDeleted, setShowDeleted] = useState(false);

  // Category creation / rename state (Owner only)
  const [newCategoryName, setNewCategoryName] = useState('');
  const [addingCategory, setAddingCategory] = useState(false);
  const [categoryBusyId, setCategoryBusyId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Item action state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItemDoc | null>(null);
  const [itemBusyId, setItemBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const loadMenu = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!restaurantId || claims.isDeactivated) return;
      if (!opts?.silent) setRefreshing(true);
      setError(null);
      try {
        const data = await getRestaurantMenuForManagement(restaurantId);
        setCategories(data.categories);
        setItems(data.items);
        setLastCheckedAt(new Date());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load menu from Firestore.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [restaurantId, claims.isDeactivated]
  );

  useEffect(() => {
    if (!restaurantId || claims.isDeactivated) {
      setLoading(false);
      return;
    }
    void loadMenu({ silent: true });
  }, [restaurantId, claims.isDeactivated, loadMenu]);

  const deletedCount = useMemo(
    () => items.filter((item) => item.deleted === true).length,
    [items]
  );

  const categoryMap = useMemo(() => {
    const map = new Map<string, CategoryDoc>();
    categories.forEach((cat) => map.set(cat.id, cat));
    return map;
  }, [categories]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (item.deleted === true && !(isOwner && showDeleted)) return false;
      if (selectedCategoryFilter !== 'all' && item.categoryId !== selectedCategoryFilter) {
        return false;
      }
      return true;
    });
  }, [items, isOwner, showDeleted, selectedCategoryFilter]);

  const itemCountsByCategory = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      if (item.deleted === true) continue;
      counts.set(item.categoryId, (counts.get(item.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [items]);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setError(null);
  };

  if (claims.isDeactivated) {
    return (
      <div className="mx-auto max-w-xl rounded-3xl border border-red-400/40 bg-red-950/50 p-6 text-sm text-red-100">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-300" aria-hidden="true" />
          <div className="space-y-2">
            <h1 className="font-display text-lg font-semibold text-red-100">
              Account deactivated
            </h1>
            <p className="text-red-200/90">
              This account has been deactivated and cannot read or update menu records. Contact the
              platform administrator for access.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const handleAddCategory = async (event: FormEvent) => {
    event.preventDefault();
    if (!isOwner || !actorUid || !restaurantId) return;
    if (!isOnline) {
      setError('You are offline. Reconnect before adding a category.');
      return;
    }
    const nextOrder =
      categories.length > 0 ? Math.max(...categories.map((c) => c.order)) + 1 : 1;
    const check = validateCategoryInput({
      name: newCategoryName,
      order: nextOrder,
      hidden: false,
    });
    if (!check.ok || !check.value) {
      setError(check.error ?? 'Invalid category name.');
      return;
    }
    setAddingCategory(true);
    setError(null);
    try {
      const catId = buildMenuDocId('cat', check.value.name);
      await createCategory(restaurantId, catId, actorUid, check.value);
      setNewCategoryName('');
      await loadMenu({ silent: true });
      flashNotice(`Category "${check.value.name}" added.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add category.');
    } finally {
      setAddingCategory(false);
    }
  };

  const handleSaveRename = async (category: CategoryDoc) => {
    if (!isOwner || !actorUid || !restaurantId) return;
    if (!isOnline) {
      setError('You are offline. Reconnect before renaming a category.');
      return;
    }
    const check = validateCategoryInput({
      name: renameDraft,
      order: category.order,
      hidden: category.hidden,
    });
    if (!check.ok || !check.value) {
      setError(check.error ?? 'Invalid category name.');
      return;
    }
    setCategoryBusyId(category.id);
    setError(null);
    try {
      await updateCategory(restaurantId, category.id, actorUid, { name: check.value.name });
      setRenamingId(null);
      setRenameDraft('');
      await loadMenu({ silent: true });
      flashNotice(`Renamed category to "${check.value.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename category.');
    } finally {
      setCategoryBusyId(null);
    }
  };

  const handleToggleCategoryHidden = async (category: CategoryDoc) => {
    if (!isOwner || !actorUid || !restaurantId) return;
    if (!isOnline) {
      setError('You are offline. Reconnect before updating category visibility.');
      return;
    }
    setCategoryBusyId(category.id);
    setError(null);
    try {
      const nextHidden = !category.hidden;
      await updateCategory(restaurantId, category.id, actorUid, { hidden: nextHidden });
      await loadMenu({ silent: true });
      flashNotice(
        nextHidden
          ? `Category "${category.name}" hidden from customers (existing carts will be blocked on re-check).`
          : `Category "${category.name}" is now visible to customers.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update category visibility.');
    } finally {
      setCategoryBusyId(null);
    }
  };

  const handleReorderCategory = async (category: CategoryDoc, direction: 'up' | 'down') => {
    if (!isOwner || !actorUid || !restaurantId) return;
    if (!isOnline) {
      setError('You are offline. Reconnect before reordering categories.');
      return;
    }
    const updates = computeCategorySwapUpdates(categories, category.id, direction);
    if (updates.length === 0) return;
    setCategoryBusyId(category.id);
    setError(null);
    try {
      await reorderCategories(restaurantId, actorUid, updates);
      await loadMenu({ silent: true });
      flashNotice(`Moved "${category.name}" ${direction}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reorder categories.');
    } finally {
      setCategoryBusyId(null);
    }
  };

  const handleSaveMenuItem = async (
    normalized: NormalizedMenuItemWrite,
    existing: MenuItemDoc | null
  ) => {
    if (!isOwner || !actorUid || !restaurantId) {
      throw new Error('Only owners can create or edit menu items.');
    }
    if (existing) {
      await updateMenuItem(restaurantId, existing.id, actorUid, normalized);
      await loadMenu({ silent: true });
      flashNotice(`Saved "${normalized.name}".`);
    } else {
      const itemId = buildMenuDocId('item', normalized.name);
      await createMenuItem(restaurantId, itemId, actorUid, normalized);
      await loadMenu({ silent: true });
      flashNotice(`Added "${normalized.name}" to the menu.`);
    }
  };

  const handleToggleSoldOut = async (item: MenuItemDoc) => {
    if (!actorUid || !restaurantId || item.deleted === true) return;
    if (!isOnline) {
      setError('You are offline. Reconnect before updating stock availability.');
      return;
    }
    setItemBusyId(item.id);
    setError(null);
    try {
      const nextSoldOut = !item.soldOut;
      await toggleMenuItemSoldOut(restaurantId, item.id, actorUid, nextSoldOut);
      setItems((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, soldOut: nextSoldOut } : row))
      );
      setLastCheckedAt(new Date());
      flashNotice(
        nextSoldOut
          ? `"${item.name}" marked Sold out.`
          : `"${item.name}" marked Available.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update sold-out status.');
    } finally {
      setItemBusyId(null);
    }
  };

  const handleToggleItemVisible = async (item: MenuItemDoc) => {
    if (!isOwner || !actorUid || !restaurantId || item.deleted === true) return;
    if (!isOnline) {
      setError('You are offline. Reconnect before changing item visibility.');
      return;
    }
    setItemBusyId(item.id);
    setError(null);
    try {
      const nextVisible = !item.visible;
      await updateMenuItem(restaurantId, item.id, actorUid, {
        name: item.name,
        categoryId: item.categoryId,
        description: item.description,
        ingredients: item.ingredients,
        price: item.price,
        imageUrl: item.imageUrl ?? '',
        sizes: item.sizes,
        addons: item.addons,
        calories: item.calories ?? null,
        visible: nextVisible,
        soldOut: item.soldOut,
        deleted: false,
      });
      await loadMenu({ silent: true });
      flashNotice(
        nextVisible
          ? `"${item.name}" is now visible on the customer menu.`
          : `"${item.name}" hidden from the customer menu.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update item visibility.');
    } finally {
      setItemBusyId(null);
    }
  };

  const handleSoftDelete = async (item: MenuItemDoc) => {
    if (!isOwner || !actorUid || !restaurantId) return;
    if (!isOnline) {
      setError('You are offline. Reconnect before deleting an item.');
      return;
    }
    setItemBusyId(item.id);
    setError(null);
    try {
      await softDeleteMenuItem(restaurantId, item.id, actorUid);
      setConfirmDeleteId(null);
      await loadMenu({ silent: true });
      flashNotice(
        `"${item.name}" removed from menu (soft-deleted). Past orders remain unchanged.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete item.');
    } finally {
      setItemBusyId(null);
    }
  };

  const handleRestore = async (item: MenuItemDoc) => {
    if (!isOwner || !actorUid || !restaurantId) return;
    if (!isOnline) {
      setError('You are offline. Reconnect before restoring an item.');
      return;
    }
    setItemBusyId(item.id);
    setError(null);
    try {
      await restoreMenuItem(restaurantId, item.id, actorUid);
      await loadMenu({ silent: true });
      flashNotice(
        `"${item.name}" restored as Hidden. Review and toggle Visible when ready.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not restore item.');
    } finally {
      setItemBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <section className="rounded-3xl border border-menu-border bg-menu-panel p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <Link
              to="/restaurant"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-menu-muted hover:text-menu-lime"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to dashboard
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-2xl font-semibold tracking-tight text-menu-text">
                Menu management
              </h1>
              <span className="rounded-full border border-menu-border bg-menu-card px-2.5 py-0.5 font-mono text-[11px] font-medium text-menu-lime">
                {getRoleLabel(claims)}
              </span>
            </div>
            <p className="text-xs text-menu-muted">
              {isOwner
                ? 'Owner access — create, edit, reorder, hide, soft-delete/restore items and toggle stock.'
                : 'Staff access — one-tap Sold out / Available toggle only. Prices, menu items, and categories are owner-only.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={refreshing || !isOnline}
              onClick={() => void loadMenu({ silent: false })}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-4 text-xs font-semibold text-menu-text hover:border-menu-subtle disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
            {isOwner && (
              <button
                type="button"
                disabled={categories.length === 0 || !isOnline}
                onClick={() => {
                  setEditingItem(null);
                  setEditorOpen(true);
                }}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-menu-lime px-5 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover disabled:opacity-60 cursor-pointer"
              >
                <Plus className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
                Add item
              </button>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-menu-border/70 pt-2.5 text-[11px] text-menu-subtle">
          <span>
            {lastCheckedAt
              ? `Last loaded: ${formatIstTimestamp(lastCheckedAt)}`
              : 'Loading menu...'}
            {' · '}
            {categories.length} categories · {items.length - deletedCount} active/hidden items
            {isOwner && deletedCount > 0 ? ` · ${deletedCount} deleted` : ''}
          </span>
          <span>Changes apply to new carts only</span>
        </div>
      </section>

      {!isOnline && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-400/40 bg-amber-950/60 px-4 py-3 text-xs text-amber-100"
        >
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <span>
            You are offline. Menu changes are not queued offline — reconnect before editing or
            toggling sold-out status.
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-2xl border border-red-400/40 bg-red-950/50 px-4 py-3 text-xs text-red-100"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="text-red-200 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-2xl border border-menu-lime/35 bg-menu-lime/10 px-4 py-3 text-xs text-menu-lime"
        >
          <div className="flex items-start gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss message"
            className="text-menu-lime/80 hover:text-menu-lime cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-3xl border border-menu-border bg-menu-panel py-16 text-sm text-menu-muted">
          <Loader2 className="h-4 w-4 animate-spin text-menu-lime" aria-hidden="true" />
          Loading menu records...
        </div>
      ) : (
        <>
          {/* Categories section */}
          <section className="rounded-3xl border border-menu-border bg-menu-panel p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold text-menu-text">Categories</h2>
                <p className="text-xs text-menu-subtle">
                  {isOwner
                    ? 'Ordered as shown on the customer menu. Hiding a category hides its items (categories cannot be hard-deleted).'
                    : 'View category ordering. Editing categories is owner-only.'}
                </p>
              </div>
            </div>

            {isOwner && (
              <form onSubmit={(e) => void handleAddCategory(e)} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  maxLength={MAX_CATEGORY_NAME_LENGTH}
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="New category name (e.g. Desserts)"
                  className="min-h-11 flex-1 min-w-[200px] rounded-full border border-menu-border bg-menu-card px-4 text-sm text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={addingCategory || !newCategoryName.trim() || !isOnline}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-menu-lime px-5 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover disabled:opacity-60 cursor-pointer"
                >
                  {addingCategory ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
                  )}
                  Add category
                </button>
              </form>
            )}

            {categories.length === 0 ? (
              <p className="rounded-2xl border border-menu-border/70 bg-menu-card p-4 text-xs text-menu-subtle">
                No categories yet.{isOwner ? ' Add a category above before creating items.' : ''}
              </p>
            ) : (
              <div className="space-y-2">
                {categories.map((cat, idx) => {
                  const busy = categoryBusyId === cat.id;
                  const renaming = renamingId === cat.id;
                  const count = itemCountsByCategory.get(cat.id) ?? 0;

                  return (
                    <div
                      key={cat.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-menu-border bg-menu-card px-4 py-3"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-menu-panel font-mono text-xs tabular-nums text-menu-subtle">
                          {idx + 1}
                        </span>
                        {renaming ? (
                          <div className="flex flex-1 flex-wrap items-center gap-2">
                            <input
                              type="text"
                              maxLength={MAX_CATEGORY_NAME_LENGTH}
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              aria-label="Rename category"
                              className="min-h-9 flex-1 min-w-[160px] rounded-xl border border-menu-lime bg-menu-panel px-3 text-sm text-menu-text focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={busy || !renameDraft.trim()}
                              onClick={() => void handleSaveRename(cat)}
                              className="inline-flex min-h-9 items-center gap-1 rounded-full bg-menu-lime px-3.5 text-xs font-semibold text-menu-canvas disabled:opacity-60 cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setRenamingId(null);
                                setRenameDraft('');
                              }}
                              className="inline-flex min-h-9 items-center rounded-full border border-menu-border px-3 text-xs text-menu-muted hover:text-menu-text cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-sm font-semibold text-menu-text">
                                {cat.name}
                              </span>
                              {cat.hidden && (
                                <span className="rounded-full border border-amber-400/35 bg-amber-950/60 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                                  Hidden
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-menu-subtle">
                              {count} {count === 1 ? 'item' : 'items'}
                            </p>
                          </div>
                        )}
                      </div>

                      {isOwner && !renaming && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy || idx === 0 || !isOnline}
                            onClick={() => void handleReorderCategory(cat, 'up')}
                            aria-label={`Move ${cat.name} up`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-menu-border bg-menu-panel text-menu-muted hover:text-menu-text disabled:opacity-35 cursor-pointer"
                          >
                            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={busy || idx === categories.length - 1 || !isOnline}
                            onClick={() => void handleReorderCategory(cat, 'down')}
                            aria-label={`Move ${cat.name} down`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-menu-border bg-menu-panel text-menu-muted hover:text-menu-text disabled:opacity-35 cursor-pointer"
                          >
                            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={busy || !isOnline}
                            onClick={() => {
                              setRenamingId(cat.id);
                              setRenameDraft(cat.name);
                            }}
                            className="inline-flex min-h-9 items-center gap-1 rounded-full border border-menu-border bg-menu-panel px-3 text-xs font-medium text-menu-text hover:border-menu-subtle disabled:opacity-40 cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            Rename
                          </button>
                          <button
                            type="button"
                            disabled={busy || !isOnline}
                            onClick={() => void handleToggleCategoryHidden(cat)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-full border border-menu-border bg-menu-panel px-3 text-xs font-medium text-menu-text hover:border-menu-subtle disabled:opacity-40 cursor-pointer"
                          >
                            {cat.hidden ? (
                              <>
                                <Eye className="h-3.5 w-3.5 text-menu-lime" aria-hidden="true" />
                                Show
                              </>
                            ) : (
                              <>
                                <EyeOff className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                                Hide
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Items section */}
          <section className="rounded-3xl border border-menu-border bg-menu-panel p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold text-menu-text">Menu items</h2>
                <p className="text-xs text-menu-subtle">
                  One-tap Sold out / Available works for both owner and staff.
                </p>
              </div>
              {isOwner && (
                <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border border-menu-border bg-menu-card px-3.5 text-xs font-medium text-menu-muted hover:text-menu-text">
                  <input
                    type="checkbox"
                    checked={showDeleted}
                    onChange={(e) => setShowDeleted(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#8CE070]"
                  />
                  Show deleted ({deletedCount})
                </label>
              )}
            </div>

            {/* Category filter pills */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedCategoryFilter('all')}
                className={`min-h-9 rounded-full px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
                  selectedCategoryFilter === 'all'
                    ? 'bg-menu-lime text-menu-canvas'
                    : 'border border-menu-border bg-menu-card text-menu-muted hover:text-menu-text'
                }`}
              >
                All categories
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategoryFilter(cat.id)}
                  className={`min-h-9 rounded-full px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
                    selectedCategoryFilter === cat.id
                      ? 'bg-menu-lime text-menu-canvas'
                      : 'border border-menu-border bg-menu-card text-menu-muted hover:text-menu-text'
                  }`}
                >
                  {cat.name}
                  {cat.hidden ? ' (Hidden)' : ''}
                </button>
              ))}
            </div>

            {filteredItems.length === 0 ? (
              <p className="rounded-2xl border border-menu-border/70 bg-menu-card p-6 text-center text-xs text-menu-subtle">
                No menu items match this view.
              </p>
            ) : (
              <div className="space-y-3">
                {filteredItems.map((item) => {
                  const busy = itemBusyId === item.id;
                  const isDeleted = item.deleted === true;
                  const parentCat = categoryMap.get(item.categoryId);
                  const confirmingDelete = confirmDeleteId === item.id;

                  return (
                    <article
                      key={item.id}
                      className={`rounded-2xl border p-4 space-y-3 ${
                        isDeleted
                          ? 'border-red-400/35 bg-red-950/20'
                          : item.soldOut
                            ? 'border-amber-400/35 bg-menu-card'
                            : 'border-menu-border bg-menu-card'
                      }`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex min-w-0 items-start gap-3">
                          <ItemThumbnail imageUrl={item.imageUrl} name={item.name} />
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-semibold text-menu-text">{item.name}</h3>
                              {isDeleted && (
                                <span className="rounded-full border border-red-400/40 bg-red-950/70 px-2 py-0.5 text-[10px] font-semibold text-red-200">
                                  Deleted
                                </span>
                              )}
                              {!isDeleted && item.soldOut && (
                                <span className="rounded-full border border-amber-400/40 bg-amber-950/70 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                                  Sold out
                                </span>
                              )}
                              {!isDeleted && !item.visible && (
                                <span className="rounded-full border border-menu-border bg-menu-panel px-2 py-0.5 text-[10px] font-semibold text-menu-muted">
                                  Hidden
                                </span>
                              )}
                              {parentCat?.hidden && (
                                <span className="rounded-full border border-amber-400/30 bg-amber-950/40 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                                  Category hidden
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-menu-muted">
                              <span className="font-mono font-semibold tabular-nums text-menu-lime">
                                {formatMenuItemPriceLabel(item)}
                              </span>
                              {' · '}
                              {parentCat?.name ?? 'Unknown category'}
                              {item.sizes.length > 0 ? ` · ${item.sizes.length} sizes` : ''}
                              {item.addons.length > 0 ? ` · ${item.addons.length} add-ons` : ''}
                              {item.calories !== null && item.calories !== undefined
                                ? ` · ${item.calories} kcal`
                                : ''}
                            </p>
                            {item.description && (
                              <p className="text-xs text-menu-subtle line-clamp-2">
                                {item.description}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {!isDeleted && (
                            <button
                              type="button"
                              disabled={busy || !isOnline}
                              onClick={() => void handleToggleSoldOut(item)}
                              className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
                                item.soldOut
                                  ? 'bg-menu-lime text-menu-canvas hover:bg-menu-lime-hover'
                                  : 'border border-amber-400/45 bg-amber-950/60 text-amber-200 hover:bg-amber-950'
                              }`}
                            >
                              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                              {item.soldOut ? 'Mark Available' : 'Mark Sold out'}
                            </button>
                          )}

                          {isOwner && !isDeleted && (
                            <>
                              <button
                                type="button"
                                disabled={busy || !isOnline}
                                onClick={() => {
                                  setEditingItem(item);
                                  setEditorOpen(true);
                                }}
                                className="inline-flex min-h-10 items-center gap-1 rounded-full border border-menu-border bg-menu-panel px-3.5 text-xs font-semibold text-menu-text hover:border-menu-subtle disabled:opacity-40 cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={busy || !isOnline}
                                onClick={() => void handleToggleItemVisible(item)}
                                className="inline-flex min-h-10 items-center gap-1 rounded-full border border-menu-border bg-menu-panel px-3.5 text-xs font-semibold text-menu-text hover:border-menu-subtle disabled:opacity-40 cursor-pointer"
                              >
                                {item.visible ? (
                                  <>
                                    <EyeOff className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                                    Hide
                                  </>
                                ) : (
                                  <>
                                    <Eye className="h-3.5 w-3.5 text-menu-lime" aria-hidden="true" />
                                    Show
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={busy || !isOnline}
                                onClick={() => setConfirmDeleteId(item.id)}
                                className="inline-flex min-h-10 items-center gap-1 rounded-full border border-red-400/35 bg-red-950/40 px-3.5 text-xs font-semibold text-red-200 hover:bg-red-950/70 disabled:opacity-40 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                Delete
                              </button>
                            </>
                          )}

                          {isOwner && isDeleted && (
                            <button
                              type="button"
                              disabled={busy || !isOnline}
                              onClick={() => void handleRestore(item)}
                              className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-menu-lime px-4 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover disabled:opacity-50 cursor-pointer"
                            >
                              {busy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              Restore (Hidden)
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Inline soft-delete confirmation (never window.confirm) */}
                      {isOwner && confirmingDelete && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-400/40 bg-red-950/50 px-4 py-3 text-xs text-red-100">
                          <span>
                            Soft-delete <strong>{item.name}</strong>? It will be hidden from the
                            customer menu immediately; past orders stay intact. You can restore it
                            from <strong>Show deleted</strong>.
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(null)}
                              className="inline-flex min-h-9 items-center rounded-full border border-menu-border bg-menu-panel px-3.5 font-semibold text-menu-text cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busy || !isOnline}
                              onClick={() => void handleSoftDelete(item)}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-red-500 px-4 font-semibold text-white hover:bg-red-400 disabled:opacity-60 cursor-pointer"
                            >
                              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                              Confirm delete
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {/* Owner-only editor modal */}
      {isOwner && (
        <MenuItemEditorModal
          open={editorOpen}
          editingItem={editingItem}
          categories={categories}
          defaultCategoryId={
            selectedCategoryFilter !== 'all'
              ? selectedCategoryFilter
              : categories[0]?.id ?? ''
          }
          isOnline={isOnline}
          onClose={() => {
            setEditorOpen(false);
            setEditingItem(null);
          }}
          onSave={handleSaveMenuItem}
        />
      )}
    </div>
  );
}
