#pragma once

#include "../gs_iterate.hpp"
#include "allocator.hpp"
#include <memory>
#include <unordered_map>
#include <vector>
#include <optional>
#include <type_traits>

namespace gs {

/**
 * GC-allocated Map implementation.
 * Preserves insertion order like JavaScript Map.
 * Uses a vector to track insertion order and an unordered_map for O(1) lookup.
 *
 * The storage is counted here too, unlike an Array's: it lives on the C++ heap,
 * which nothing else would give back for a map held only by local variables.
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

    // Compact items by removing tombstones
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

    Map() : storage_(std::make_shared<Storage>()) {}

    // A Map is a handle: copying one shares the entries, as in TypeScript. No
    // move is declared, so a moved-from Map still has storage
    Map(const Map& other) = default;
    Map& operator=(const Map& other) = default;

    // Get value by key
    // For pointer types: returns V (pointer) or nullptr
    // For value types: returns V* (pointer to value) or nullptr
    V get(const K& key) const {
        auto it = storage_->index.find(key);
        if (it == storage_->index.end()) {
            // Return default-constructed value (matches JavaScript undefined for primitives)
            return V{};
        }
        return storage_->items[it->second].second;
    }

    // get() for a destination that can hold "nothing"
    std::optional<V> try_get(const K& key) const {
        auto it = storage_->index.find(key);
        if (it == storage_->index.end()) {
            return std::nullopt;
        }
        return storage_->items[it->second].second;
    }

    // Set key-value pair
    void set(const K& key, const V& value) const {
        auto it = storage_->index.find(key);
        if (it != storage_->index.end()) {
            // Key exists - update value in place
            storage_->items[it->second].second = value;
        } else {
            // New key - append to items and record index
            storage_->index[key] = storage_->items.size();
            storage_->items.emplace_back(key, value);
        }
    }

    // Check if key exists
    bool has(const K& key) const {
        return storage_->index.find(key) != storage_->index.end();
    }

    // Delete key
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

    // Clear all entries
    void clear() const {
        if (storage_->iterations.active()) { storage_->index.clear(); return; }
        storage_->items.clear();
        storage_->index.clear();
    }

    // Get size
    size_t size() const {
        return storage_->index.size();
    }

    // forEach - iterate over entries in insertion order
    // Callback signature: (value, key) => void (matches JavaScript Map.forEach)
    template<typename Func>
    void forEach(Func callback) const {
        for (auto [key, value] : gs::iterate(*this)) {
            callback(value, key);
        }
    }

    // Forward declaration for Array<T>
    template<typename T> friend class Array;

    // Get keys as array
    Array<K> keys() const;
    
    // Get values as array  
    Array<V> values() const;

    // As in TypeScript, === asks whether two values are the same map
    bool operator==(const Map& other) const { return storage_ == other.storage_; }
    bool operator!=(const Map& other) const { return storage_ != other.storage_; }

    // Iterators for range-based for loops (in insertion order, skip tombstones)
    iterator begin() { return iterator(storage_->items.begin(), storage_->items.end(), &storage_->index, storage_->items.data()); }
    iterator end() { return iterator(storage_->items.end(), storage_->items.end(), &storage_->index, storage_->items.data()); }
    const_iterator begin() const { return const_iterator(storage_->items.begin(), storage_->items.end(), &storage_->index, storage_->items.data()); }
    const_iterator end() const { return const_iterator(storage_->items.end(), storage_->items.end(), &storage_->index, storage_->items.data()); }
    const_iterator cbegin() const { return const_iterator(storage_->items.cbegin(), storage_->items.cend(), &storage_->index, storage_->items.data()); }
    const_iterator cend() const { return const_iterator(storage_->items.cend(), storage_->items.cend(), &storage_->index, storage_->items.data()); }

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

// Include Array for keys()/values() implementations
template<typename T> class Array;

} // namespace gs

// Include array.hpp after Map declaration to avoid circular dependency
#include "array.hpp"

namespace gs {

// Implement keys() and values() after Array is defined
template<typename K, typename V>
Array<K> Map<K, V>::keys() const {
    Array<K> result;
    for (const auto& [key, value] : *this) {
        result.push(key);
    }
    return result;
}

template<typename K, typename V>
Array<V> Map<K, V>::values() const {
    Array<V> result;
    for (const auto& [key, value] : *this) {
        result.push(value);
    }
    return result;
}

} // namespace gs
