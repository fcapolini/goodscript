#pragma once

/**
 * The garbage collector of GC mode: bdwgc (vendor/bdwgc), a conservative mark and
 * sweep collector. collector.cpp replaces `operator new` with it, so everything the
 * program allocates, inside the standard library too, is collected and is looked
 * through for references.
 *
 * Include this before any header that brings in threads: it has pthread_create
 * go through the collector, which has to know of every thread.
 */

#ifndef GC_THREADS
#define GC_THREADS 1
#endif
#define GC_NOT_DLL 1
#include "../../../vendor/bdwgc/include/gc.h"

#include <cstddef>

namespace gs::gc {

/** Zeroed memory that will never hold a pointer, which the collector need not look through */
void* allocateAtomic(std::size_t bytes);

/**
 * A thrown object is copied into memory the C++ library gets with malloc, which the
 * collector does not look through. An object that may be thrown says where it is, and
 * how to ask how large it is; if it is not on the collector's heap it is looked
 * through until it is forgotten
 */
struct Span {
  const void* from;
  const void* to;
};
using SpanOf = Span (*)(const void*);

void keep(const void* object, SpanOf span);
void forget(const void* object);

/**
 * While there is one, what this thread gets from `operator new` is looked through but
 * not collected: it is freed only by `delete`, as memory of malloc is. For code of
 * others, which may hold on to what it allocates where the collector does not look: in
 * a thread_local variable, or in what a thread is started with
 */
class LibraryMemory {
public:
  LibraryMemory();
  ~LibraryMemory();
  LibraryMemory(const LibraryMemory&) = delete;
  LibraryMemory& operator=(const LibraryMemory&) = delete;
};

/**
 * Has the collector know of the thread this is on, for as long as there is one. A thread
 * started through its pthread_create is known already; GNU's C++ library starts a
 * std::thread from inside itself, where that redirection does not reach
 */
class KnownThread {
public:
  KnownThread();
  ~KnownThread();
  KnownThread(const KnownThread&) = delete;
  KnownThread& operator=(const KnownThread&) = delete;

private:
  bool added_ = false;
};

}  // namespace gs::gc
