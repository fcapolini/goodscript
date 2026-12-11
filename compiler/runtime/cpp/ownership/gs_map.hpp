#pragma once

#include "../gs_iterate.hpp"
#include <algorithm>
#include <memory>
#include <unordered_map>
#include <unordered_set>
#include <optional>
#include <vector>
#include "gs_array.hpp"

namespace gs {

/**
 * GoodScript Map class - TypeScript-compatible map wrapper
 * 
 * Preserves insertion order like JavaScript Map.
 * Uses a vector to track insertion order and an unordered_map for O(1) lookup.
 * Designed for composition, not inheritance from std::unordered_map.
 */
template<typename K, typename V>
class Map {
private:
  struct Storage {
    std::vector<std::pair<K, V>> items;  // Insertion-ordered storage
    std::unordered_map<K, size_t> index; // Key -> index in items for O(1) lookup
    Iterations iterations;
  };

  std::shared_ptr<Storage> storage_;
  
  // Allow Object class to access impl_ for keys/values/entries
  friend class Object;

public:
  // Custom iterator that skips tombstones
  class iterator {
  private:
    typename std::vector<std::pair<K, V>>::iterator current_;
    typename std::vector<std::pair<K, V>>::iterator end_;
    const std::unordered_map<K, size_t>* index_;
    const std::pair<K, V>* first_;
    
    template<typename It>
    
    bool dead(It it) const {
    
      auto found = index_->find(it->first);
    
      return found == index_->end() ||
    
          found->second != static_cast<std::size_t>(&*it - first_);
    
    }

    
    void skip_tombstones() {
      while (current_ != end_ && dead(current_)) {
        ++current_;
      }
    }
    
  public:
    using iterator_category = std::forward_iterator_tag;
    using value_type = std::pair<K, V>;
    using difference_type = std::ptrdiff_t;
    using pointer = std::pair<K, V>*;
    using reference = std::pair<K, V>&;
    
    iterator(typename std::vector<std::pair<K, V>>::iterator current,
             typename std::vector<std::pair<K, V>>::iterator end,
             const std::unordered_map<K, size_t>* index,
        const std::pair<K, V>* first)
      : current_(current), end_(end), index_(index), first_(first) {
      skip_tombstones();
    }
    
    reference operator*() { return *current_; }
    pointer operator->() { return &(*current_); }
    
    iterator& operator++() {
      ++current_;
      skip_tombstones();
      return *this;
    }
    
    iterator operator++(int) {
      iterator tmp = *this;
      ++(*this);
      return tmp;
    }
    
    bool operator==(const iterator& other) const {
      return current_ == other.current_;
    }
    
    bool operator!=(const iterator& other) const {
      return current_ != other.current_;
    }
  };
  
  class const_iterator {
  private:
    typename std::vector<std::pair<K, V>>::const_iterator current_;
    typename std::vector<std::pair<K, V>>::const_iterator end_;
    const std::unordered_map<K, size_t>* index_;
    const std::pair<K, V>* first_;
    
    template<typename It>
    
    bool dead(It it) const {
    
      auto found = index_->find(it->first);
    
      return found == index_->end() ||
    
          found->second != static_cast<std::size_t>(&*it - first_);
    
    }

    
    void skip_tombstones() {
      while (current_ != end_ && dead(current_)) {
        ++current_;
      }
    }
    
  public:
    using iterator_category = std::forward_iterator_tag;
    using value_type = std::pair<K, V>;
    using difference_type = std::ptrdiff_t;
    using pointer = const std::pair<K, V>*;
    using reference = const std::pair<K, V>&;
    
    const_iterator(typename std::vector<std::pair<K, V>>::const_iterator current,
                   typename std::vector<std::pair<K, V>>::const_iterator end,
                   const std::unordered_map<K, size_t>* index,
        const std::pair<K, V>* first)
      : current_(current), end_(end), index_(index), first_(first) {
      skip_tombstones();
    }
    
    reference operator*() const { return *current_; }
    pointer operator->() const { return &(*current_); }
    
    const_iterator& operator++() {
      ++current_;
      skip_tombstones();
      return *this;
    }
    
    const_iterator operator++(int) {
      const_iterator tmp = *this;
      ++(*this);
      return tmp;
    }
    
    bool operator==(const const_iterator& other) const {
      return current_ == other.current_;
    }
    
    bool operator!=(const const_iterator& other) const {
      return current_ != other.current_;
    }
  };

  // Type aliases for STL compatibility
  using key_type = K;
  using mapped_type = V;
  using value_type = std::pair<K, V>;
  // iterator and const_iterator are defined as classes above
  
  // Constructors
  Map() : storage_(std::make_shared<Storage>()) {}
  Map(std::initializer_list<value_type> init) : Map() {
    for (const auto& [k, v] : init) {
      set(k, v);
    }
  }
  Map(std::unordered_map<K, V> map) : Map() {
    for (auto& [k, v] : map) {
      set(std::move(k), std::move(v));
    }
  }

  // A Map is a handle: copying one shares the entries, as in TypeScript. No
  // move is declared, so a moved-from Map still has storage
  Map(const Map& other) = default;
  Map& operator=(const Map& other) = default;
  
  // TypeScript/JavaScript Map API
  
  /**
   * Reserve space for expected number of elements
   * Helps avoid rehashing during bulk inserts
   */
  void reserve(int capacity) const {
    storage_->items.reserve(static_cast<size_t>(capacity));
    storage_->index.reserve(static_cast<size_t>(capacity));
  }
  
  /**
   * Returns the number of key-value pairs in the map
   * Equivalent to TypeScript: map.size
   */
  int size() const {
    return static_cast<int>(storage_->index.size());
  }
  
  /**
   * Sets the value for the key in the map
   * Equivalent to TypeScript: map.set(key, value)
   * Returns the map itself for chaining
   * Preserves insertion order - updates don't change order
   */
  const Map<K, V>& set(const K& key, const V& value) const {
    auto it = storage_->index.find(key);
    if (it != storage_->index.end()) {
      // Key exists - update value in place
      storage_->items[it->second].second = value;
    } else {
      // New key - append to items and record index
      storage_->index[key] = storage_->items.size();
      storage_->items.emplace_back(key, value);
    }
    return *this;
  }
  
  const Map<K, V>& set(const K& key, V&& value) const {
    auto it = storage_->index.find(key);
    if (it != storage_->index.end()) {
      storage_->items[it->second].second = std::move(value);
    } else {
      storage_->index[key] = storage_->items.size();
      storage_->items.emplace_back(key, std::move(value));
    }
    return *this;
  }
  
  const Map<K, V>& set(K&& key, const V& value) const {
    auto it = storage_->index.find(key);
    if (it != storage_->index.end()) {
      storage_->items[it->second].second = value;
    } else {
      auto key_copy = key;
      storage_->index[std::move(key)] = storage_->items.size();
      storage_->items.emplace_back(std::move(key_copy), value);
    }
    return *this;
  }
  
  const Map<K, V>& set(K&& key, V&& value) const {
    auto it = storage_->index.find(key);
    if (it != storage_->index.end()) {
      storage_->items[it->second].second = std::move(value);
    } else {
      auto key_copy = key;
      storage_->index[std::move(key)] = storage_->items.size();
      storage_->items.emplace_back(std::move(key_copy), std::move(value));
    }
    return *this;
  }
  
  /**
   * Returns the value associated with the key, or nullptr if not found
   * Equivalent to TypeScript: map.get(key)
   * Returns pointer to allow null return (matches JS undefined semantics)
   */
  V* get(const K& key) const {
    auto it = storage_->index.find(key);
    if (it != storage_->index.end()) {
      return &storage_->items[it->second].second;
    }
    return nullptr;
  }
  
  /**
   * Returns the value associated with the key, or a default value if not found
   * Optimized for primitive types to avoid optional unwrapping overhead
   * Not part of JavaScript API - C++ optimization
   */
  V get_or_default(const K& key, const V& defaultValue) const {
    auto it = storage_->index.find(key);
    if (it != storage_->index.end()) {
      return storage_->items[it->second].second;
    }
    return defaultValue;
  }
  
  /**
   * Subscript operator - returns pointer to value or nullptr if not found
   * Equivalent to TypeScript: map[key] (though TS uses map.get(key))
   * Matches Array operator[] semantics (returns pointer)
   */
  V* operator[](const K& key) const {
    auto it = storage_->index.find(key);
    if (it != storage_->index.end()) {
      return &storage_->items[it->second].second;
    }
    return nullptr;
  }
  
  /**
   * Returns a boolean indicating whether an element with the specified key exists
   * Equivalent to TypeScript: map.has(key)
   */
  bool has(const K& key) const {
    return storage_->index.find(key) != storage_->index.end();
  }
  
  /**
   * Removes the specified element from the map
   * Equivalent to TypeScript: map.delete(key)
   * Returns true if the element was removed, false otherwise
   * Maintains insertion order by using tombstone (null key)
   */
  bool delete_(const K& key) const {
    auto it = storage_->index.find(key);
    if (it != storage_->index.end()) {
      size_t idx = it->second;
      storage_->index.erase(it);
      // Mark as deleted by clearing the pair (tombstone)
      storage_->items[idx] = {};
      // Periodically compact if too many tombstones
      if (!storage_->iterations.active() && storage_->index.size() < storage_->items.size() / 2 && storage_->items.size() > 100) {
        compact();
      }
      return true;
    }
    return false;
  }
  
  // Note: 'delete' is a C++ keyword, so we use 'delete_' instead
  // The codegen should map map.delete() to map.delete_()
  
  /**
   * Removes all elements from the map
   * Equivalent to TypeScript: map.clear()
   */
  void clear() const {
    if (storage_->iterations.active()) { storage_->index.clear(); return; }
    storage_->items.clear();
    storage_->index.clear();
  }

private:
  /**
   * Compact items by removing tombstones
   * and updating the storage_->index map
   */
  void compact() const {
    std::vector<std::pair<K, V>> new_items;
    new_items.reserve(storage_->index.size());
    std::unordered_map<K, size_t> new_index;
    new_index.reserve(storage_->index.size());
    
    for (size_t i = 0; i < storage_->items.size(); ++i) {
      // Check if this slot is occupied (not a tombstone)
      if (live(i)) {
        new_index[storage_->items[i].first] = new_items.size();
        new_items.push_back(std::move(storage_->items[i]));
      }
    }
    
    storage_->items = std::move(new_items);
    storage_->index = std::move(new_index);
  }

public:
  
  /**
   * Calls a callback function for each key-value pair in the map
   * Equivalent to TypeScript: map.forEach(callback)
   * Iterates in insertion order
   */
  template<typename Fn>
  void forEach(Fn&& callback) const {
    for (auto [key, value] : gs::iterate(*this)) {
      callback(value, key);
    }
  }
  
  /**
   * Returns an array of all keys in the map
   * Equivalent to TypeScript: Array.from(map.keys())
   * Returns keys in insertion order
   */
  Array<K> keys() const {
    Array<K> result;
    for (const auto& [key, value] : *this) {
      result.push(key);
    }
    return result;
  }
  
  /**
   * Returns an array of all values in the map
   * Equivalent to TypeScript: Array.from(map.values())
   * Returns values in insertion order
   */
  Array<V> values() const {
    Array<V> result;
    for (const auto& [key, value] : *this) {
      result.push(value);
    }
    return result;
  }
  
  /**
   * Returns an array of [key, value] pairs
   * Equivalent to TypeScript: Array.from(map.entries())
   * Returns entries in insertion order
   */
  Array<std::pair<K, V>> entries() const {
    Array<std::pair<K, V>> result;
    for (const auto& [key, value] : *this) {
      result.push(std::make_pair(key, value));
    }
    return result;
  }
  
  // STL-compatible iterators (in insertion order, automatically skip tombstones)
  
  iterator begin() { return iterator(storage_->items.begin(), storage_->items.end(), &storage_->index, storage_->items.data()); }
  iterator end() { return iterator(storage_->items.end(), storage_->items.end(), &storage_->index, storage_->items.data()); }
  const_iterator begin() const { return const_iterator(storage_->items.begin(), storage_->items.end(), &storage_->index, storage_->items.data()); }
  const_iterator end() const { return const_iterator(storage_->items.end(), storage_->items.end(), &storage_->index, storage_->items.data()); }
  const_iterator cbegin() const { return const_iterator(storage_->items.cbegin(), storage_->items.cend(), &storage_->index, storage_->items.data()); }
  const_iterator cend() const { return const_iterator(storage_->items.cend(), storage_->items.cend(), &storage_->index, storage_->items.data()); }
  
  // Conversion operators for C++ interop
  
  /**
   * Build and return an unordered_map from current items
   * Note: This loses insertion order information
   */
  std::unordered_map<K, V> to_unordered_map() const {
    std::unordered_map<K, V> result;
    for (const auto& [key, value] : *this) {
      result[key] = value;
    }
    return result;
  }
  
  // As in TypeScript, === asks whether two values are the same map
  
  bool operator==(const Map<K, V>& other) const {
    return storage_ == other.storage_;
  }
  
  bool operator!=(const Map<K, V>& other) const {
    return storage_ != other.storage_;
  }

public:
  // Walking by position: see gs_iterate.hpp
  const Iterations& iterations() const { return storage_->iterations; }
  std::size_t slots() const { return storage_->items.size(); }
  bool live(std::size_t i) const {
    auto it = storage_->index.find(storage_->items[i].first);
    return it != storage_->index.end() && it->second == i;
  }
  auto slot(std::size_t i) const { return storage_->items[i]; }
};

/**
 * GoodScript Set class - TypeScript-compatible set wrapper
 * 
 * Preserves insertion order like JavaScript Set.
 * Uses a vector to track insertion order and an unordered_map for O(1) lookup.
 */
template<typename T>
class Set {
private:
  std::vector<T> items_;               // Insertion-ordered storage
  std::unordered_map<T, size_t> index_; // Value -> index in items_ for O(1) lookup

  // Compact the items_ vector by removing tombstones
  void compact() {
    std::vector<T> new_items;
    new_items.reserve(index_.size());
    std::unordered_map<T, size_t> new_index;
    new_index.reserve(index_.size());
    
    for (size_t i = 0; i < items_.size(); ++i) {
      // Check if this position is the canonical one for this value
      auto it = index_.find(items_[i]);
      if (it != index_.end() && it->second == i) {
        new_index[items_[i]] = new_items.size();
        new_items.push_back(std::move(items_[i]));
      }
    }
    
    items_ = std::move(new_items);
    index_ = std::move(new_index);
  }

public:
  // Custom iterator that skips tombstones
  class iterator {
  private:
    typename std::vector<T>::iterator current_;
    typename std::vector<T>::iterator end_;
    const std::unordered_map<T, size_t>* index_;
    typename std::vector<T>::iterator begin_; // Need to calculate position
    
    void skip_tombstones() {
      while (current_ != end_) {
        size_t pos = std::distance(begin_, current_);
        auto it = index_->find(*current_);
        // This position is valid if the index points to it
        if (it != index_->end() && it->second == pos) {
          break;
        }
        ++current_;
      }
    }
    
  public:
    using iterator_category = std::forward_iterator_tag;
    using value_type = T;
    using difference_type = std::ptrdiff_t;
    using pointer = T*;
    using reference = T&;
    
    iterator(typename std::vector<T>::iterator begin,
             typename std::vector<T>::iterator current,
             typename std::vector<T>::iterator end,
             const std::unordered_map<T, size_t>* index)
      : current_(current), end_(end), index_(index), begin_(begin) {
      skip_tombstones();
    }
    
    reference operator*() { return *current_; }
    pointer operator->() { return &(*current_); }
    
    iterator& operator++() {
      ++current_;
      skip_tombstones();
      return *this;
    }
    
    iterator operator++(int) {
      iterator tmp = *this;
      ++(*this);
      return tmp;
    }
    
    bool operator==(const iterator& other) const {
      return current_ == other.current_;
    }
    
    bool operator!=(const iterator& other) const {
      return current_ != other.current_;
    }
  };

  class const_iterator {
  private:
    typename std::vector<T>::const_iterator current_;
    typename std::vector<T>::const_iterator end_;
    const std::unordered_map<T, size_t>* index_;
    typename std::vector<T>::const_iterator begin_;
    
    void skip_tombstones() {
      while (current_ != end_) {
        size_t pos = std::distance(begin_, current_);
        auto it = index_->find(*current_);
        // This position is valid if the index points to it
        if (it != index_->end() && it->second == pos) {
          break;
        }
        ++current_;
      }
    }
    
  public:
    using iterator_category = std::forward_iterator_tag;
    using value_type = T;
    using difference_type = std::ptrdiff_t;
    using pointer = const T*;
    using reference = const T&;
    
    const_iterator(typename std::vector<T>::const_iterator begin,
                   typename std::vector<T>::const_iterator current,
                   typename std::vector<T>::const_iterator end,
                   const std::unordered_map<T, size_t>* index)
      : current_(current), end_(end), index_(index), begin_(begin) {
      skip_tombstones();
    }
    
    reference operator*() const { return *current_; }
    pointer operator->() const { return &(*current_); }
    
    const_iterator& operator++() {
      ++current_;
      skip_tombstones();
      return *this;
    }
    
    const_iterator operator++(int) {
      const_iterator tmp = *this;
      ++(*this);
      return tmp;
    }
    
    bool operator==(const const_iterator& other) const {
      return current_ == other.current_;
    }
    
    bool operator!=(const const_iterator& other) const {
      return current_ != other.current_;
    }
  };

  // Type aliases for STL compatibility
  using value_type = T;
  // iterator and const_iterator are defined as classes above
  
  // Constructors
  Set() = default;
  Set(std::initializer_list<T> init) {
    for (const auto& value : init) {
      add(value);
    }
  }
  Set(std::unordered_set<T> set) {
    for (auto& value : set) {
      add(std::move(value));
    }
  }
  Set(const Set& other) = default;
  Set(Set&& other) noexcept = default;
  
  // Assignment
  Set& operator=(const Set& other) = default;
  Set& operator=(Set&& other) noexcept = default;
  
  // TypeScript/JavaScript Set API
  
  /**
   * Returns the number of elements in the set
   * Equivalent to TypeScript: set.size
   */
  int size() const {
    return static_cast<int>(index_.size());
  }
  
  /**
   * Adds a value to the set (insertion-order preserving)
   * Equivalent to TypeScript: set.add(value)
   * Returns the set itself for chaining
   */
  Set<T>& add(const T& value) {
    // Check if already exists
    if (index_.find(value) != index_.end()) {
      return *this; // Already in set, maintain original insertion order
    }
    
    // Add to vector and index
    index_[value] = items_.size();
    items_.push_back(value);
    
    // Compact if too many tombstones (same threshold as Map)
    if (!iterations_.active() && items_.size() > index_.size() * 2) {
      compact();
    }
    
    return *this;
  }
  
  Set<T>& add(T&& value) {
    // Check if already exists
    if (index_.find(value) != index_.end()) {
      return *this;
    }
    
    // Add to vector and index
    size_t idx = items_.size();
    items_.push_back(std::move(value));
    index_[items_.back()] = idx;
    
    // Compact if too many tombstones
    if (!iterations_.active() && items_.size() > index_.size() * 2) {
      compact();
    }
    
    return *this;
  }
  
  /**
   * Returns a boolean indicating whether an element exists in the set
   * Equivalent to TypeScript: set.has(value)
   */
  bool has(const T& value) const {
    return index_.find(value) != index_.end();
  }
  
  /**
   * Removes the specified element from the set
   * Equivalent to TypeScript: set.delete(value)
   * Returns true if the element was removed, false otherwise
   * 
   * Uses tombstone pattern - marks slot as deleted but preserves indices
   */
  bool delete_(const T& value) {
    auto it = index_.find(value);
    if (it == index_.end()) {
      return false;
    }
    
    // Remove from index (creates tombstone in items_)
    index_.erase(it);
    
    // Compact if too many tombstones
    if (!iterations_.active() && items_.size() > index_.size() * 2) {
      compact();
    }
    
    return true;
  }
  
  /**
   * Removes all elements from the set
   * Equivalent to TypeScript: set.clear()
   */
  void clear() {
    if (iterations_.active()) { index_.clear(); return; }
    items_.clear();
    index_.clear();
  }
  
  /**
   * Calls a callback function for each element in the set
   * Equivalent to TypeScript: set.forEach(callback)
   */
  template<typename Fn>
  void forEach(Fn&& callback) const {
    for (auto value : gs::iterate(*this)) {
      callback(value);
    }
  }
  
  /**
   * Returns an array of all values in insertion order
   * Equivalent to TypeScript: Array.from(set.values())
   */
  Array<T> values() const {
    Array<T> result;
    for (const auto& value : *this) {
      result.push_back(value);
    }
    return result;
  }
  
  // STL-compatible iterators (skip tombstones, preserve insertion order)
  
  iterator begin() { return iterator(items_.begin(), items_.begin(), items_.end(), &index_); }
  iterator end() { return iterator(items_.begin(), items_.end(), items_.end(), &index_); }
  const_iterator begin() const { return const_iterator(items_.begin(), items_.begin(), items_.end(), &index_); }
  const_iterator end() const { return const_iterator(items_.begin(), items_.end(), items_.end(), &index_); }
  const_iterator cbegin() const { return const_iterator(items_.begin(), items_.begin(), items_.end(), &index_); }
  const_iterator cend() const { return const_iterator(items_.begin(), items_.end(), items_.end(), &index_); }
  
  // Comparison operators
  
  bool operator==(const Set<T>& other) const {
    if (index_.size() != other.index_.size()) {
      return false;
    }
    // Sets are equal if they contain the same elements (order doesn't matter for equality)
    for (const auto& value : *this) {
      if (!other.has(value)) {
        return false;
      }
    }
    return true;
  }
  
  bool operator!=(const Set<T>& other) const {
    return !(*this == other);
  }

public:
  // Walking by position: see gs_iterate.hpp
  const Iterations& iterations() const { return iterations_; }
  std::size_t slots() const { return items_.size(); }
  bool live(std::size_t i) const {
    auto it = index_.find(items_[i]);
    return it != index_.end() && it->second == i;
  }
  auto slot(std::size_t i) const { return items_[i]; }
  Iterations iterations_;
};

} // namespace gs
