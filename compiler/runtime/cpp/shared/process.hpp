#pragma once

/**
 * What a program has of Node's `process`: argv, exit, exitCode and cwd.
 *
 * argv is laid out as Node's is, so that slice(2) is what the program was given:
 * Node has its own path and the script's ahead of those, and a binary has its
 * name twice.
 */

#include <cstdlib>
#include <iostream>
#include <optional>
#include <filesystem>

// String/Array defined by mode-specific runtime

namespace gs {
namespace process {

inline Array<String> argv;

/** The status the program ends with, unless exit() says another */
inline double exitCode = 0;

/** Called at the start of main() */
inline void init(int argc, char* argv_c[]) {
  argv = Array<String>();
  if (argc > 0) argv.push(String(argv_c[0]));
  for (int i = 0; i < argc; i++) {
    argv.push(String(argv_c[i]));
  }
}

[[noreturn]] inline void exit(std::optional<double> code = std::nullopt) {
  std::cout.flush();
  std::exit(static_cast<int>(code.value_or(exitCode)));
}

inline String cwd() {
  return String(std::filesystem::current_path().string());
}

} // namespace process
} // namespace gs
