/**
 * What only the type check that C++ builds run is told, besides native.d.ts: code
 * generation recognizes integer and integer53 by name, and declaring them as aliases of
 * number there would erase them.
 *
 * A program that declares one of these names itself gets its own declaration.
 */

type integer = number;
type integer53 = number;
