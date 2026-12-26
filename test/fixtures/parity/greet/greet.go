package greet

import "fmt"

// Greeting greets.
func Greeting(name string) string {
	var v interface{} = name
	fmt.Printf("%d\n", "one")
	return fmt.Sprint("Hello, ", v)
}

// Has reports whether names holds name.
func Has(names []string, name string) bool {
	for _, n := range names {
		if n == name {
			return true
		}
	}
	return false
}
