#pragma once

/**
 * Memory for the program's objects in ownership mode.
 *
 * gs::make_shared allocates an object and its reference count as one small block. Taking
 * those from free lists of their own, a list for each size, costs a fraction of what
 * malloc does, which is most of the time of a program that makes many objects.
 *
 * A freed block goes back to the list of its size, to be used again, and is not returned
 * to the system. The lists are per thread, so they need no lock: a block freed on another
 * thread than made it joins that thread's list. The program's objects are made on the
 * thread of the event loop; a short-lived thread that made them would strand what is left
 * of its chunk.
 */

#include <cstddef>
#include <new>

namespace gs::detail {

/** Blocks larger than this come from operator new */
inline constexpr std::size_t kPooled = 256;

template <std::size_t Size>
class Pool {
  static_assert(Size % alignof(std::max_align_t) == 0 && Size <= kPooled);
  static constexpr std::size_t kChunk = 16 * 1024;

  struct Free { Free* next; };
  static inline thread_local Free* free_ = nullptr;
  static inline thread_local unsigned char* next_ = nullptr;  // not yet handed out
  static inline thread_local unsigned char* end_ = nullptr;

public:
  static void* take() {
    if (Free* block = free_) {
      free_ = block->next;
      return block;
    }
    if (next_ == end_) {
      next_ = static_cast<unsigned char*>(::operator new(kChunk / Size * Size));
      end_ = next_ + kChunk / Size * Size;
    }
    void* block = next_;
    next_ += Size;
    return block;
  }

  static void give(void* memory) noexcept {
    free_ = ::new (memory) Free{free_};
  }
};

/** An allocator for std::allocate_shared */
template <typename T>
struct PoolAllocator {
  using value_type = T;

  static constexpr std::size_t size() {
    constexpr std::size_t unit = alignof(std::max_align_t);
    return (sizeof(T) + unit - 1) / unit * unit;
  }
  static constexpr bool pooled() { return size() <= kPooled && alignof(T) <= alignof(std::max_align_t); }

  PoolAllocator() = default;
  template <typename U> PoolAllocator(const PoolAllocator<U>&) {}

  T* allocate(std::size_t count) {
    if constexpr (pooled()) {
      if (count == 1) return static_cast<T*>(Pool<size()>::take());
    }
    return static_cast<T*>(::operator new(count * sizeof(T), std::align_val_t(alignof(T))));
  }

  void deallocate(T* memory, std::size_t count) noexcept {
    if constexpr (pooled()) {
      if (count == 1) return Pool<size()>::give(memory);
    }
    ::operator delete(memory, std::align_val_t(alignof(T)));
  }

  template <typename U> bool operator==(const PoolAllocator<U>&) const { return true; }
};

}  // namespace gs::detail
