#pragma once

/**
 * Iteration by position, for both memory modes.
 *
 * A loop body may change the collection it walks, which can move its storage.
 * These ranges hold a position instead of a pointer into it, and hand out
 * copies of the elements. As in TypeScript, elements added during a for-of
 * loop are visited and deleted ones are not.
 */

#include <cstddef>
#include <utility>

namespace gs {

template<typename T> class Array;
template<typename K, typename V> class Map;
template<typename T> class Set;

/**
 * How many loops are walking a map or set. While there are any, deleted
 * entries keep their slots, so that positions stay put. A copy of a set starts
 * with none; handles to a map share one count.
 */
struct Iterations {
  mutable int count = 0;

  Iterations() = default;
  Iterations(const Iterations&) {}
  Iterations& operator=(const Iterations&) { return *this; }
  bool active() const { return count > 0; }
};

struct IterationEnd {};

/** An array, by index. Holds its own handle, so the loop keeps the array */
template<typename T>
class ArrayRange {
public:
  explicit ArrayRange(const Array<T>& array) : array_(array) {}

  struct iterator {
    ArrayRange* range;
    std::size_t index;

    auto operator*() const { return range->array_.get_or_default(static_cast<int>(index)); }
    iterator& operator++() { ++index; return *this; }
    bool operator!=(IterationEnd) const {
      return index < static_cast<std::size_t>(range->array_.length());
    }
  };

  iterator begin() { return iterator{this, 0}; }
  IterationEnd end() { return {}; }

private:
  Array<T> array_;
};

/**
 * A map or set, by slot, skipping the deleted ones. For a map, C is a handle of
 * its own; a set is still a value, so C refers to it unless it is a temporary
 */
template<typename C>
class SlotRange {
public:
  explicit SlotRange(C table) : table_(std::forward<C>(table)) { ++table_.iterations().count; }
  ~SlotRange() { --table_.iterations().count; }
  SlotRange(const SlotRange&) = delete;
  SlotRange& operator=(const SlotRange&) = delete;

  struct iterator {
    SlotRange* range;
    std::size_t index;

    auto operator*() const { return range->table_.slot(index); }
    iterator& operator++() { ++index; return *this; }
    bool operator!=(IterationEnd) {
      while (index < range->table_.slots() && !range->table_.live(index)) ++index;
      return index < range->table_.slots();
    }
  };

  iterator begin() { return iterator{this, 0}; }
  IterationEnd end() { return {}; }

private:
  C table_;
};

// All three, or the fallback below would be the better match for some arrays
template<typename T>
ArrayRange<T> iterate(Array<T>& array) { return ArrayRange<T>(array); }
template<typename T>
ArrayRange<T> iterate(const Array<T>& array) { return ArrayRange<T>(array); }
template<typename T>
ArrayRange<T> iterate(Array<T>&& array) { return ArrayRange<T>(array); }

template<typename K, typename V>
SlotRange<Map<K, V>> iterate(Map<K, V>& map) { return SlotRange<Map<K, V>>(map); }
template<typename K, typename V>
SlotRange<Map<K, V>> iterate(const Map<K, V>& map) { return SlotRange<Map<K, V>>(map); }
template<typename K, typename V>
SlotRange<Map<K, V>> iterate(Map<K, V>&& map) { return SlotRange<Map<K, V>>(map); }

template<typename T>
SlotRange<Set<T>&> iterate(Set<T>& set) { return SlotRange<Set<T>&>(set); }
template<typename T>
SlotRange<const Set<T>&> iterate(const Set<T>& set) { return SlotRange<const Set<T>&>(set); }
template<typename T>
SlotRange<Set<T>> iterate(Set<T>&& set) { return SlotRange<Set<T>>(std::move(set)); }

/** Anything else is walked as it is. A temporary is kept for the whole loop */
template<typename C>
C iterate(C&& other) { return std::forward<C>(other); }

} // namespace gs
