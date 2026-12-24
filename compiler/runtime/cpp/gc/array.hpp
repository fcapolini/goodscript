#pragma once

#include "allocator.hpp"
#include "string.hpp"

// The memory behind a gs::Array in the GC runtime: the collector's heap, which frees
// what nothing refers to any more, so releasing is nothing to do
namespace gs::detail {

struct ArrayMemory {
  template <typename T>
  static T* allocate(size_t count) { return gc::Allocator::alloc_array<T>(count); }

  template <typename T>
  static void release(T*) {}

  template <typename V>
  class Handle {
    V* object_ = gc::Allocator::alloc<V>();

  public:
    Handle() = default;
    explicit Handle(std::nullptr_t) : object_(nullptr) {}  // holds nothing, allocates nothing
    explicit operator bool() const { return object_ != nullptr; }
    V* operator->() const { return object_; }
    V& operator*() const { return *object_; }
    bool operator==(const Handle& other) const { return object_ == other.object_; }
    bool operator!=(const Handle& other) const { return object_ != other.object_; }
  };
};

}  // namespace gs::detail

#include "../shared/array.hpp"
