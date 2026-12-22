#pragma once

#include "../gs_iterate.hpp"
#include "allocator.hpp"
#include "string.hpp"
#include "string-builder.hpp"
#include <iostream>  // For std::ostream and operator<<
#include <stdexcept>
#include <algorithm>
#include <vector>
#include <optional>
#include <cstring>   // For memcpy, memmove
#include <type_traits>  // For std::is_trivially_copyable

namespace gs {

// Forward declaration
class StringBuilder;

/**
 * GC-allocated Array implementation (Optimized).
 *
 * An Array is a handle: copying one copies a pointer, so every holder sees the
 * same elements, as in TypeScript. Methods that change the elements are const,
 * as they would be through a pointer. Use slice() for a copy.
 * 
 * Optimizations:
 * - 1.5x growth factor (less memory waste than 2x)
 * - memcpy for POD types (faster bulk copy)
 * - Smarter initial capacity
 */
template<typename T>
class Array {
private:
    struct Storage {
        T* data = nullptr;
        size_t length = 0;
        size_t capacity = 0;
    };

    Storage* storage_;

    // Growth factor: 1.5x is optimal balance between:
    // - Memory waste (2x wastes 50%, 1.5x wastes 33%)
    // - Reallocation frequency (1.5x reallocates ~2.7 more times)
    // - Cache efficiency (1.5x has better locality)
    static constexpr double GROWTH_FACTOR = 1.5;
    static constexpr size_t MIN_CAPACITY = 8;  // Start with 8 elements

    size_t calculate_growth(size_t current) const {
        if (current == 0) return MIN_CAPACITY;
        size_t growth = static_cast<size_t>(current * GROWTH_FACTOR);
        return std::max(growth, current + 1);  // Ensure at least +1
    }

    void resize_capacity(size_t new_capacity) const {
        T* new_data = gc::Allocator::alloc_array<T>(new_capacity);
        
        if (storage_->data && storage_->length > 0) {
            // Use memcpy for POD types (10-50x faster than element copy)
            if (std::is_trivially_copyable<T>::value) {
                std::memcpy(new_data, storage_->data, storage_->length * sizeof(T));
            } else {
                // Move existing elements for non-POD types
                for (size_t i = 0; i < storage_->length; ++i) {
                    new_data[i] = std::move(storage_->data[i]);
                }
            }
        }
        
        storage_->data = new_data;
        storage_->capacity = new_capacity;
    }

public:
    Array() : storage_(gc::Allocator::alloc<Storage>()) {}

    explicit Array(size_t initial_capacity) : Array() {
        reserve(initial_capacity);
    }

    // Initializer list constructor
    Array(std::initializer_list<T> init) : Array() {
        reserve(init.size());
        for (const T& elem : init) {
            push(elem);
        }
    }

    // Copying and assigning share the storage

    // Element access with optimized auto-resize
    T& operator[](size_t index) {
        // Auto-resize if needed (1.5x growth for efficiency)
        if (index >= storage_->capacity) {
            size_t new_capacity = std::max(index + 1, calculate_growth(storage_->capacity));
            resize_capacity(new_capacity);
        }
        if (index >= storage_->length) {
            storage_->length = index + 1;
        }
        return storage_->data[index];
    }

    const T& operator[](size_t index) const {
        if (index >= storage_->length) {
            throw std::out_of_range("Array index out of bounds");
        }
        return storage_->data[index];
    }

    // Properties
    size_t length() const { return storage_->length; }
    size_t size() const { return storage_->length; }
    
    /**
     * Sets the length of the array (JavaScript semantics)
     * Equivalent to TypeScript: arr.length = newLength
     * Truncates if newLength < current length, pads with default values if larger
     */
    void setLength(int newLength) const {
        if (newLength < 0) {
            throw std::invalid_argument("Array length must be non-negative");
        }
        size_t new_len = static_cast<size_t>(newLength);
        
        if (new_len > storage_->capacity) {
            resize_capacity(new_len);
        }
        
        // Initialize new elements to default values if expanding
        for (size_t i = storage_->length; i < new_len; ++i) {
            storage_->data[i] = T{};
        }
        
        storage_->length = new_len;
    }

    /**
     * Reserves capacity for at least the specified number of elements
     * This is a performance optimization to avoid reallocations during push()
     */
    void reserve(size_t new_capacity) const {
        if (new_capacity > storage_->capacity) {
            resize_capacity(new_capacity);
        }
    }
    
    /**
     * Returns the current capacity (number of elements that can be stored without reallocation)
     */
    size_t capacity() const {
        return storage_->capacity;
    }

    // Methods with optimized growth
    // Returns the new length
    int push(const T& value) const {
        if (storage_->length >= storage_->capacity) {
            // value may be one of our elements, which growing moves from. A
            // trivially copyable one stays readable in the old buffer
            if constexpr (!std::is_trivially_copyable<T>::value) {
                const T copy = value;
                resize_capacity(calculate_growth(storage_->capacity));
                storage_->data[storage_->length++] = copy;
                return static_cast<int>(storage_->length);
            }
            resize_capacity(calculate_growth(storage_->capacity));
        }
        storage_->data[storage_->length++] = value;
        return static_cast<int>(storage_->length);
    }

      // xs.push(...ys) appends every element of ys, and returns the new length
      int pushAll(const Array<T>& other) const {
        const size_t n = other.storage_->length;
        for (size_t i = 0; i < n; i++) push(other.storage_->data[i]);
        return static_cast<int>(storage_->length);
      }

      // push(a, b, ...) appends in order and returns the new length
      template <typename... Rest>
      int push(const T& first, const T& second, const Rest&... rest) const {
        push(first);
        return push(second, rest...);
      }

      // unshift(a, b, ...) puts them at the front in the order given
      template <typename... Rest>
      int unshift(const T& first, const T& second, const Rest&... rest) const {
        unshift(second, rest...);
        return unshift(first);
      }

    void push_back(const T& value) const {
        push(value);
    }

    T pop() const {
        if (storage_->length == 0) {
            return T{};
        }
        return storage_->data[--storage_->length];
    }

    int unshift(const T& value) const {
        if (storage_->length >= storage_->capacity) {
            // value may be one of our elements, which growing moves from
            const T copy = value;
            resize_capacity(calculate_growth(storage_->capacity));
            return unshift(copy);
        }
        
        // Shift elements right - use memmove for POD types
        if (std::is_trivially_copyable<T>::value && storage_->length > 0) {
            std::memmove(storage_->data + 1, storage_->data, storage_->length * sizeof(T));
        } else {
            for (size_t i = storage_->length; i > 0; --i) {
                storage_->data[i] = storage_->data[i - 1];
            }
        }
        
        storage_->data[0] = value;
        return static_cast<int>(++storage_->length);
    }

    // pop() and shift() for a destination that can hold "nothing"
    std::optional<T> try_pop() const {
        if (storage_->length == 0) return std::nullopt;
        return pop();
    }

    std::optional<T> try_shift() const {
        if (storage_->length == 0) return std::nullopt;
        return shift();
    }

    T shift() const {
        if (storage_->length == 0) {
            return T{};
        }
        
        T result = storage_->data[0];
        
        // Shift elements left - use memmove for POD types
        if (std::is_trivially_copyable<T>::value && storage_->length > 1) {
            std::memmove(storage_->data, storage_->data + 1, (storage_->length - 1) * sizeof(T));
        } else {
            for (size_t i = 1; i < storage_->length; ++i) {
                storage_->data[i - 1] = storage_->data[i];
            }
        }
        
        --storage_->length;
        return result;
    }

    // Resize array to new size
    void resize(size_t new_size) const {
        if (new_size > storage_->capacity) {
            // Grow as push does, or filling by index would copy on every write
            resize_capacity(std::max(new_size, calculate_growth(storage_->capacity)));
        }
        // If shrinking, elements beyond new_size are abandoned
        // If growing, new elements are default-initialized
        if (new_size > storage_->length) {
            for (size_t i = storage_->length; i < new_size; ++i) {
                storage_->data[i] = T();  // Default-initialize new elements
            }
        }
        storage_->length = new_size;
    }

    int64_t indexOf(const T& value) const {
        for (size_t i = 0; i < storage_->length; ++i) {
            if (storage_->data[i] == value) {
                return static_cast<int64_t>(i);
            }
        }
        return -1;
    }

    // Concatenate arrays (returns new array)
    // splice(start, deleteCount, a, b, ...) takes out elements and puts the items in their place
    template <typename... Items>
    Array<T> splice(int start, int deleteCount, const Items&... items) const {
        const int len = static_cast<int>(storage_->length);
        const int from = start < 0 ? std::max(0, len + start) : std::min(start, len);
        const int count = std::max(0, std::min(deleteCount, len - from));
        Array<T> removed;
        Array<T> tail;
        for (int i = from; i < from + count; i++) removed.push(storage_->data[i]);
        for (int i = from + count; i < len; i++) tail.push(storage_->data[i]);
        storage_->length = static_cast<size_t>(from);
        (push(static_cast<T>(items)), ...);
        for (int i = 0; i < static_cast<int>(tail.storage_->length); i++) push(tail.storage_->data[i]);
        return removed;
    }

    // concat(a, b, ...) joins them all, in order
    template <typename... Rest>
    Array<T> concat(const Array<T>& first, const Array<T>& second, const Rest&... rest) const {
        return concat(first).concat(second, rest...);
    }

    Array<T> concat(const Array<T>& other) const {
        Array<T> result(storage_->length + other.storage_->length);
        // Copy elements from this array
        for (size_t i = 0; i < storage_->length; ++i) {
            result.push(storage_->data[i]);
        }
        // Copy elements from other array
        for (size_t i = 0; i < other.storage_->length; ++i) {
            result.push(other.storage_->data[i]);
        }
        return result;
    }

    // Join array elements into a string
    String join(const String& separator = String(",")) const {
        if (storage_->length == 0) {
            return String("");
        }
        
        if (storage_->length == 1) {
            return String::from(storage_->data[0]);
        }
        
        // Use StringBuilder for efficient concatenation
        // Pre-calculate total size to allocate once
        size_t total_size = 0;
        for (size_t i = 0; i < storage_->length; ++i) {
            String elem = String::from(storage_->data[i]);
            total_size += elem.length();
        }
        if (storage_->length > 1) {
            total_size += separator.length() * (storage_->length - 1);
        }
        
        // Create StringBuilder with pre-calculated capacity
        StringBuilder sb(total_size + 1);
        
        // Build the result
        sb.append(String::from(storage_->data[0]));
        for (size_t i = 1; i < storage_->length; ++i) {
            sb.append(separator);
            sb.append(String::from(storage_->data[i]));
        }
        
        return sb.toString();
    }

    // Higher-order array methods

    // A callback may change the array: walk it by position, stop at the length it
    // had at the start, and pass a copy of each element
    template<typename F>
    auto map(F func) const -> Array<decltype(func(std::declval<T>()))> {
        const Array self = *this;
        using R = decltype(func(std::declval<T>()));
        Array<R> result(self.storage_->length);
        for (size_t i = 0, n = self.storage_->length; i < n && i < self.storage_->length; ++i) {
            const T element = self.storage_->data[i];
            result.push(func(element));
        }
        return result;
    }

    template<typename F>
    Array<T> filter(F predicate) const {
        const Array self = *this;
        Array<T> result;
        for (size_t i = 0, n = self.storage_->length; i < n && i < self.storage_->length; ++i) {
            const T element = self.storage_->data[i];
            if (predicate(element)) {
                result.push(element);
            }
        }
        return result;
    }

    template<typename R, typename F>
    R reduce(F func, R initial) const {
        const Array self = *this;
        R accumulator = initial;
        for (size_t i = 0, n = self.storage_->length; i < n && i < self.storage_->length; ++i) {
            const T element = self.storage_->data[i];
            accumulator = func(accumulator, element);
        }
        return accumulator;
    }

    template<typename F>
    std::optional<T> find(F predicate) const {
        const Array self = *this;
        for (size_t i = 0, n = self.storage_->length; i < n && i < self.storage_->length; ++i) {
            const T element = self.storage_->data[i];
            if (predicate(element)) {
                return element;
            }
        }
        return std::nullopt;
    }

    template<typename F>
    int64_t findIndex(F predicate) const {
        const Array self = *this;
        for (size_t i = 0, n = self.storage_->length; i < n && i < self.storage_->length; ++i) {
            const T element = self.storage_->data[i];
            if (predicate(element)) {
                return static_cast<int64_t>(i);
            }
        }
        return -1;
    }

    template<typename F>
    bool some(F predicate) const {
        const Array self = *this;
        for (size_t i = 0, n = self.storage_->length; i < n && i < self.storage_->length; ++i) {
            const T element = self.storage_->data[i];
            if (predicate(element)) {
                return true;
            }
        }
        return false;
    }

    template<typename F>
    bool every(F predicate) const {
        const Array self = *this;
        for (size_t i = 0, n = self.storage_->length; i < n && i < self.storage_->length; ++i) {
            const T element = self.storage_->data[i];
            if (!predicate(element)) {
                return false;
            }
        }
        return true;
    }

    template<typename F>
    void forEach(F func) const {
        const Array self = *this;
        for (size_t i = 0, n = self.storage_->length; i < n && i < self.storage_->length; ++i) {
            const T element = self.storage_->data[i];
            func(element);
        }
    }

    /**
     * Performance optimization methods (not part of JavaScript API)
     */

    /**
     * Safe element access with default value (JavaScript semantics)
     * Returns default value for out-of-bounds or negative indices
     * Equivalent to JavaScript: arr[index] || defaultValue
     */
    // Two overloads: a default argument would build a T{} on every call
    T get_or_default(int index) const {
        if (index < 0 || index >= static_cast<int>(storage_->length)) {
            return T{};
        }
        return storage_->data[static_cast<size_t>(index)];
    }

    T get_or_default(int index, const T& defaultValue) const {
        if (index < 0 || index >= static_cast<int>(storage_->length)) {
            return defaultValue;
        }
        return storage_->data[static_cast<size_t>(index)];
    }

    /**
     * Direct element access by reference (no bounds checking)
     * For performance-critical code where bounds are known to be valid
     */
    T& at_ref(int index) {
        return storage_->data[static_cast<size_t>(index)];
    }

    const T& at_ref(int index) const {
        return storage_->data[static_cast<size_t>(index)];
    }

    /**
     * Subscript operator for convenient array indexing
     * Returns const reference for efficient access
     */
    const T& operator[](int index) const {
        return at_ref(index);
    }

    T& operator[](int index) {
        return at_ref(index);
    }

    /**
     * Direct element assignment without bounds checking or resize
     * For performance-critical code where bounds are known to be valid
     */
    void set_unchecked(int index, const T& value) const {
        storage_->data[static_cast<size_t>(index)] = value;
    }

    /**
     * arr[index] = value, growing the array to reach the index.
     * Returns the element, as the value of the assignment.
     */
    const T& set(int index, T value) const {
        if (index < 0) {
            throw std::out_of_range("Array index must not be negative");
        }
        size_t idx = static_cast<size_t>(index);
        if (idx >= storage_->length) {
            resize(idx + 1);
        }
        return storage_->data[idx] = std::move(value);
    }

    Array<T> slice(int64_t start = 0, int64_t end = -1) const {
        if (start < 0) start = std::max(int64_t(0), int64_t(storage_->length) + start);
        if (end < 0) end = storage_->length;
        if (end > int64_t(storage_->length)) end = storage_->length;
        if (start >= end) return Array<T>();

        Array<T> result;
        for (int64_t i = start; i < end; ++i) {
            result.push(storage_->data[i]);
        }
        return result;
    }

    template<typename F>
    Array<T> sort(F comparator) const {
        const Array self = *this;
        // The comparator may change the array, so sort a copy and put it back.
        // As in TypeScript, elements added meanwhile stay
        std::vector<T> sorted(self.storage_->data, self.storage_->data + self.storage_->length);
        // JavaScript comparators return number (negative/zero/positive)
        // C++ std::sort expects bool comparator
        std::sort(sorted.begin(), sorted.end(), [&](const T& a, const T& b) {
            auto result = comparator(a, b);
            return result < 0;
        });
        if (self.storage_->length < sorted.size()) {
            self.resize(sorted.size());
        }
        std::move(sorted.begin(), sorted.end(), self.storage_->data);
        return self;
    }

    Array<T> reverse() const {
        std::reverse(storage_->data, storage_->data + storage_->length);
        return *this;
    }

    // Check if array includes a value
    bool includes(const T& searchElement) const {
        for (size_t i = 0; i < storage_->length; ++i) {
            if (storage_->data[i] == searchElement) {
                return true;
            }
        }
        return false;
    }

    // As in TypeScript, === asks whether two values are the same array
    bool operator==(const Array& other) const { return storage_ == other.storage_; }
    bool operator!=(const Array& other) const { return storage_ != other.storage_; }

    // Iterators for range-based for loops
    T* begin() { return storage_->data; }
    T* end() { return storage_->data + storage_->length; }
    const T* begin() const { return storage_->data; }
    const T* end() const { return storage_->data + storage_->length; }
};

// String::split() implementation (must be after Array is defined)
inline Array<String> String::split(const String& separator) const {
    Array<String> result;
    
    if (length_ == 0) {
        return result;
    }
    
    if (separator.length_ == 0) {
        // Split into individual characters
        for (size_t i = 0; i < length_; ++i) {
            result.push(charAt(i));
        }
        return result;
    }
    
    size_t start = 0;
    while (start < length_) {
        // Find next occurrence of separator
        int64_t pos = indexOf(separator, start);
        
        if (pos == -1) {
            // No more separators, add rest of string
            result.push(substring(start));
            break;
        }
        
        // Add substring before separator
        result.push(substring(start, static_cast<size_t>(pos)));
        start = static_cast<size_t>(pos) + separator.length_;
    }
    
    return result;
}

// Stream output operators for Array types (must be after Array template definition)
inline std::ostream& operator<<(std::ostream& os, const Array<double>& arr) {
    os << "[";
    for (size_t i = 0; i < arr.length(); ++i) {
        if (i > 0) os << ", ";
        os << arr[static_cast<int>(i)];
    }
    os << "]";
    return os;
}

inline std::ostream& operator<<(std::ostream& os, const Array<int32_t>& arr) {
    os << "[";
    for (size_t i = 0; i < arr.length(); ++i) {
        if (i > 0) os << ", ";
        os << arr[static_cast<int>(i)];
    }
    os << "]";
    return os;
}

inline std::ostream& operator<<(std::ostream& os, const Array<String>& arr) {
    os << "[";
    for (size_t i = 0; i < arr.length(); ++i) {
        if (i > 0) os << ", ";
        // Use c_str() directly to avoid potential operator<< issues
        os << "\"" << arr[static_cast<int>(i)].c_str() << "\"";
    }
    os << "]";
    return os;
}

} // namespace gs
