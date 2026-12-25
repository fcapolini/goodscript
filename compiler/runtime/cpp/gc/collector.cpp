// What the collector needs that can only be defined once in a program: see collector.hpp

#include "collector.hpp"
#include "../../../vendor/bdwgc/include/gc_mark.h"

#include <cstdlib>
#include <functional>
#include <map>
#include <new>

namespace {

/** The registry is held in memory of malloc, both to stay out of what it looks through
 * and because it is changed with the collector's lock held, where nothing can be
 * allocated from the collector */
template <typename T>
struct Malloced {
  using value_type = T;
  Malloced() = default;
  template <typename U> Malloced(const Malloced<U>&) {}
  T* allocate(std::size_t count) {
    void* memory = std::malloc(count * sizeof(T));
    if (!memory) throw std::bad_alloc();
    return static_cast<T*>(memory);
  }
  void deallocate(T* memory, std::size_t) { std::free(memory); }
  template <typename U> bool operator==(const Malloced<U>&) const { return true; }
};

using Kept = std::map<const void*, gs::gc::SpanOf, std::less<const void*>,
                      Malloced<std::pair<const void* const, gs::gc::SpanOf>>>;

Kept* kept = nullptr;  // never destroyed: objects may be forgotten while the program ends
GC_push_other_roots_proc others = nullptr;

thread_local int forLibrary = 0;  // how many LibraryMemory there are on this thread

void GC_CALLBACK pushKept() {
  if (others) others();  // the stacks of threads, among other things
  if (!kept) return;
  for (auto& [object, span] : *kept) {
    gs::gc::Span memory = span(object);
    GC_push_all(const_cast<void*>(memory.from), const_cast<void*>(memory.to));
  }
}

/** What the heap starts at. From the few megabytes bdwgc starts with, a program that allocates
 * much collects over and over while its heap is small. Pages not yet used take no memory */
constexpr std::size_t kInitialHeap = 64 * 1024 * 1024;

bool start() {
  GC_set_all_interior_pointers(1);
  GC_init();
  // (GC_INITIAL_HEAP_SIZE, which GC_init has read, says otherwise)
  if (!std::getenv("GC_INITIAL_HEAP_SIZE") && GC_get_heap_size() < kInitialHeap) {
    GC_expand_hp(kInitialHeap - GC_get_heap_size());
  }
  GC_allow_register_threads();
  // what it warns of would be mixed with what the program writes
  GC_set_warn_proc(GC_ignore_warn_proc);
  void* memory = std::malloc(sizeof(Kept));
  if (memory) kept = new (memory) Kept();
  others = GC_get_push_other_roots();
  GC_set_push_other_roots(pushKept);
  return true;
}

void ready() {
  static const bool started = start();
  (void)started;
}

void* taken(void* memory) {
  if (!memory) throw std::bad_alloc();
  return memory;
}

struct Change {
  const void* object;
  gs::gc::SpanOf span;
};

void* GC_CALLBACK change(void* data) {
  auto* wanted = static_cast<Change*>(data);
  if (wanted->span) (*kept)[wanted->object] = wanted->span;
  else kept->erase(wanted->object);
  return nullptr;
}

}  // namespace

namespace gs::gc {

void* allocateAtomic(std::size_t bytes) {
  ready();
  void* memory = taken(GC_MALLOC_ATOMIC(bytes));
  return __builtin_memset(memory, 0, bytes);
}

LibraryMemory::LibraryMemory() { ++forLibrary; }
LibraryMemory::~LibraryMemory() { --forLibrary; }

KnownThread::KnownThread() {
  GC_stack_base stack;
  added_ = GC_get_stack_base(&stack) == GC_SUCCESS && GC_register_my_thread(&stack) == GC_SUCCESS;
}
KnownThread::~KnownThread() {
  if (added_) GC_unregister_my_thread();
}

void keep(const void* object, SpanOf span) {
  ready();
  // one of the collector's heap is looked through as it is, and must be let go of
  if (GC_base(const_cast<void*>(object))) return;
  Change wanted{object, span};
  GC_call_with_alloc_lock(change, &wanted);
}

void forget(const void* object) {
  ready();
  if (GC_base(const_cast<void*>(object))) return;
  Change wanted{object, nullptr};
  GC_call_with_alloc_lock(change, &wanted);
}

}  // namespace gs::gc

// The array and nothrow forms of the standard library come to these

void* operator new(std::size_t bytes) {
  ready();
  return taken(forLibrary > 0 ? GC_MALLOC_UNCOLLECTABLE(bytes) : GC_MALLOC(bytes));
}

void* operator new(std::size_t bytes, std::align_val_t alignment) {
  ready();
  return taken(GC_memalign(static_cast<std::size_t>(alignment), bytes));
}

void operator delete(void* memory) noexcept { GC_FREE(memory); }
void operator delete(void* memory, std::size_t) noexcept { GC_FREE(memory); }
void operator delete(void* memory, std::align_val_t) noexcept {
  if (memory) GC_FREE(GC_base(memory));
}
void operator delete(void* memory, std::size_t, std::align_val_t) noexcept {
  if (memory) GC_FREE(GC_base(memory));
}
