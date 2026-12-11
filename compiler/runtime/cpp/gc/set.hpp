#pragma once

#include "../gs_iterate.hpp"
#include "allocator.hpp"
#include <memory>
#include <vector>
#include <unordered_map>

namespace gs {

/**
 * GC-allocated Set implementation.
 * Preserves insertion order like JavaScript Set.
 * Uses vector for ordered storage and unordered_map for O(1) lookup.
 *
 * Counted storage, for the same reason as a Map's.
 */
template<typename T>
class Set {
private:
    struct Storage {
        std::vector<T> items;               // Insertion-ordered storage
        std::unordered_map<T, size_t> index; // Value -> index in items for O(1) lookup
        Iterations iterations;
    };

    std::shared_ptr<Storage> storage_;

    // Compact the storage_->items vector by removing tombstones
    void compact() const {
        std::vector<T> new_items;
        new_items.reserve(storage_->index.size());
        std::unordered_map<T, size_t> new_index;
        new_index.reserve(storage_->index.size());
        
        for (size_t i = 0; i < storage_->items.size(); ++i) {
            // Check if this position is the canonical one for this value
            auto it = storage_->index.find(storage_->items[i]);
            if (it != storage_->index.end() && it->second == i) {
                new_index[storage_->items[i]] = new_items.size();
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
        typename std::vector<T>::iterator current_;
        typename std::vector<T>::iterator end_;
        const std::unordered_map<T, size_t>* index_;
        typename std::vector<T>::iterator begin_;
        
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

    Set() : storage_(std::make_shared<Storage>()) {}

    // A Set is a handle: copying one shares the values, as in TypeScript. No
    // move is declared, so a moved-from Set still has storage
    Set(const Set& other) = default;
    Set& operator=(const Set& other) = default;

    /** new Set(values), from an array or another set */
    template<typename Source>
    static Set from(const Source& source) {
        Set result;
        for (const auto& value : gs::iterate(source)) result.add(value);
        return result;
    }

    // Add value (insertion-order preserving)
    const Set& add(const T& value) const {
        // Check if already exists
        if (storage_->index.find(value) != storage_->index.end()) {
            return *this; // Already in set, maintain original insertion order
        }
        
        // Add to vector and index
        storage_->index[value] = storage_->items.size();
        storage_->items.push_back(value);
        
        // Compact if too many tombstones (same threshold as Map)
        if (!storage_->iterations.active() && storage_->items.size() > storage_->index.size() * 2) {
            compact();
        }
        return *this;
    }

    // Check if value exists
    bool has(const T& value) const {
        return storage_->index.find(value) != storage_->index.end();
    }

    // Delete value (uses tombstone pattern)
    bool delete_(const T& value) const {
        auto it = storage_->index.find(value);
        if (it == storage_->index.end()) {
            return false;
        }
        
        // Remove from index (creates tombstone in storage_->items)
        storage_->index.erase(it);
        
        // Compact if too many tombstones
        if (!storage_->iterations.active() && storage_->items.size() > storage_->index.size() * 2) {
            compact();
        }
        
        return true;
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

    template<typename Fn>
    void forEach(Fn&& callback) const {
        for (auto value : gs::iterate(*this)) {
            callback(value);
        }
    }

    // As in TypeScript, === asks whether this is the same set
    bool operator==(const Set& other) const { return storage_ == other.storage_; }
    bool operator!=(const Set& other) const { return storage_ != other.storage_; }

    // Forward declaration for Array<T>
    template<typename U> friend class Array;

    // Get values as array (in insertion order)
    Array<T> values() const;

    // Iterators for range-based for loops (skip tombstones, preserve insertion order)
    iterator begin() { return iterator(storage_->items.begin(), storage_->items.begin(), storage_->items.end(), &storage_->index); }
    iterator end() { return iterator(storage_->items.begin(), storage_->items.end(), storage_->items.end(), &storage_->index); }
    const_iterator begin() const { return const_iterator(storage_->items.begin(), storage_->items.begin(), storage_->items.end(), &storage_->index); }
    const_iterator end() const { return const_iterator(storage_->items.begin(), storage_->items.end(), storage_->items.end(), &storage_->index); }

public:
    // Walking by position: see gs_iterate.hpp
    const Iterations& iterations() const { return storage_->iterations; }
    std::size_t slots() const { return storage_->items.size(); }
    bool live(std::size_t i) const {
        auto it = storage_->index.find(storage_->items[i]);
        return it != storage_->index.end() && it->second == i;
    }
    auto slot(std::size_t i) const { return storage_->items[i]; }
};

// Include Array for values() implementation
template<typename T> class Array;

} // namespace gs

// Include array.hpp after Set declaration to avoid circular dependency
#include "array.hpp"

namespace gs {

// Implement values() after Array is defined (in insertion order)
template<typename T>
Array<T> Set<T>::values() const {
    Array<T> result;
    for (const auto& value : *this) {
        result.push(value);
    }
    return result;
}

} // namespace gs

