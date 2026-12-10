import {
  Beef, Fish, Snowflake, Carrot, Citrus, Milk, Soup, Flame, Wheat, Coffee, CakeSlice,
  Package, SprayCan, Shapes, type LucideIcon,
} from 'lucide-react'
import { ITEM_GROUP_LABELS, type Item, type ItemGroup } from '../../shared/types'

/** The chip for items with no group yet. */
export const NO_GROUP = 'other'
export type GroupKey = ItemGroup | typeof NO_GROUP

const ICONS: Record<GroupKey, LucideIcon> = {
  meat: Beef,
  seafood: Fish,
  frozen: Snowflake,
  vegetables: Carrot,
  fruit: Citrus,
  dairy: Milk,
  sauces: Soup,
  spices: Flame,
  dry: Wheat,
  beverage: Coffee,
  baking: CakeSlice,
  packaging: Package,
  supplies: SprayCan,
  other: Shapes,
}

export const groupKeyOf = (item: Pick<Item, 'order_group'>): GroupKey => item.order_group ?? NO_GROUP
export const groupLabel = (key: GroupKey): string => (key === NO_GROUP ? 'Other' : ITEM_GROUP_LABELS[key])

/** The small line icon of a group. */
export function GroupIcon({ group, size = 16 }: { group: GroupKey; size?: number }) {
  const Icon = ICONS[group]
  return <Icon size={size} strokeWidth={1.9} aria-hidden />
}

/** True when every word typed appears somewhere in the item's name ("chick wing" finds Chicken Wing). */
export function matchesSearch(name: string, search: string): boolean {
  const hay = name.toLowerCase()
  return search.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w))
}
