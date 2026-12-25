#pragma once

/**
 * gs::Counted: the reference-counted pointer to what belongs to the program, for the code
 * both runtimes share. In ownership mode it is gs::shared_ptr, whose count is not atomic.
 * What another thread may hold, such as the state of a promise, is held by std::shared_ptr.
 */

#ifdef GS_GC_MODE

#include <memory>

namespace gs {
template <typename T> using Counted = std::shared_ptr<T>;
template <typename T, typename... Args>
Counted<T> makeCounted(Args&&... args) { return std::make_shared<T>(std::forward<Args>(args)...); }
}

#else

#include "../ownership/shared_ptr.hpp"

namespace gs {
template <typename T> using Counted = shared_ptr<T>;
template <typename T, typename... Args>
Counted<T> makeCounted(Args&&... args) { return gs::make_shared<T>(std::forward<Args>(args)...); }
}

#endif
