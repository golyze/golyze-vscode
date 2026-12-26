package main

import (
	"sort"

	"example.com/parity/greet"
)

type point struct{ x int }

func main() {
	message := "héllo"
	/* 😀 é */ message = message
	names := []string{"b", "a"}
	sort.Slice(names, func(i, j int) bool { return names[i] < names[j] })
	for _, p := range []point{{1}} {
		p.x = 2
	}
	println(greet.Greeting(message), greet.Has(names, "a"))
}
