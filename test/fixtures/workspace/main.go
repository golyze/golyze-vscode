package main

import "example.com/fixture/greet"

func main() {
	name := "world"
	name = name
	println(greet.Greeting(name))
}
